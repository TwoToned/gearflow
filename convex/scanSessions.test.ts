// @vitest-environment node
//
// convex/scanSessions.ts: phone as scanner (FEATUREDOCS/85). A laptop opens a session, a phone in the same org
// with warehouse scan claims the one-time code, the laptop allows it by name, reads flow in order and the laptop
// writes results back. Codes are single-use and short-lived, the secret is never stored, other orgs and roles
// without scan are refused, and time ends a session on read and in the sweep.
import { convexTest } from "convex-test";
import { register as registerRateLimiter } from "@convex-dev/rate-limiter/test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import schema from "./schema";
import { api, internal } from "./_generated/api";
import {
  PAIR_CODE_TTL_MS,
  PAIR_IDLE_TTL_MS,
  PAIR_LAPTOP_GONE_MS,
  PAIR_REQUEST_TTL_MS,
  PAIR_RETENTION_MS,
  hashPairSecret,
} from "./lib/scanPairing";

const modules = import.meta.glob("./**/*.ts");
const ORG = "org_1";
const T0 = 1_800_000_000_000;
const laptopUser = { subject: "user_laptop", orgId: ORG };
const phoneUser = { subject: "user_phone", orgId: ORG };
const viewerUser = { subject: "user_viewer", orgId: ORG };
const otherOrgUser = { subject: "user_x", orgId: "org_2" };
const SECRET = "abcdefghijklmnopqrstuv"; // 22 base64url chars
const WRONG = "ABCDEFGHIJKLMNOPQRSTUV";

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(T0);
});
afterEach(() => {
  vi.useRealTimers();
});

async function makeT() {
  const t = convexTest(schema, modules);
  registerRateLimiter(t, "rateLimiter");
  await t.run(async (ctx) => {
    await ctx.db.insert("members", { id: "m1", organizationId: ORG, userId: "user_laptop", role: "member" });
    await ctx.db.insert("members", { id: "m2", organizationId: ORG, userId: "user_phone", role: "warehouse" });
    await ctx.db.insert("members", { id: "m3", organizationId: ORG, userId: "user_viewer", role: "viewer" });
    await ctx.db.insert("members", { id: "m4", organizationId: "org_2", userId: "user_x", role: "owner" });
    await ctx.db.insert("users", { id: "user_laptop", name: "Jayden", email: "j@example.test" } as never);
    await ctx.db.insert("users", { id: "user_phone", name: "Sam", email: "s@example.test" } as never);
  });
  return t;
}

async function open(t: Awaited<ReturnType<typeof makeT>>) {
  const { sessionId } = await t
    .withIdentity(laptopUser)
    .mutation(api.scanSessions.createNative, { orgId: ORG, secretHash: await hashPairSecret(SECRET) });
  return sessionId;
}

async function pairActive(t: Awaited<ReturnType<typeof makeT>>) {
  const sessionId = await open(t);
  await t.withIdentity(phoneUser).mutation(api.scanSessions.claimNative, { sessionId, secret: SECRET, deviceLabel: "iPhone" });
  await t.withIdentity(laptopUser).mutation(api.scanSessions.respondNative, { sessionId, answer: "allow" });
  return sessionId;
}

const CODE_GONE = /expired or was already used/;
const GONE = { ok: false, message: expect.stringMatching(CODE_GONE) };

describe("scanSessions pairing", () => {
  test("create → claim → allow → scan → result, end to end", async () => {
    const t = await makeT();
    const laptop = t.withIdentity(laptopUser);
    const phone = t.withIdentity(phoneUser);
    const sessionId = await open(t);

    expect(await laptop.query(api.scanSessions.laptopView, { sessionId })).toMatchObject({ status: "waiting", pending: [] });

    await phone.mutation(api.scanSessions.claimNative, { sessionId, secret: SECRET, deviceLabel: "  Sam's\niPhone  " });
    expect(await laptop.query(api.scanSessions.laptopView, { sessionId })).toMatchObject({
      status: "requested",
      phoneUserName: "Sam",
      phoneDeviceLabel: "Sam's iPhone",
    });
    // Nothing flows before Allow.
    await expect(phone.mutation(api.scanSessions.pushScanNative, { sessionId, clientScanId: "c0", raw: "X" })).rejects.toThrow(/ended/);

    await laptop.mutation(api.scanSessions.respondNative, { sessionId, answer: "allow" });
    expect((await phone.query(api.scanSessions.phoneView, { sessionId }))?.status).toBe("active");
    expect((await phone.query(api.scanSessions.phoneView, { sessionId }))?.ownerName).toBe("Jayden");

    await phone.mutation(api.scanSessions.pushScanNative, { sessionId, clientScanId: "c1", raw: " ASSET-1 " });
    await phone.mutation(api.scanSessions.pushScanNative, { sessionId, clientScanId: "c2", raw: "ASSET-2" });
    const view = await laptop.query(api.scanSessions.laptopView, { sessionId });
    expect(view?.pending.map((p) => [p.seq, p.raw])).toEqual([
      [1, "ASSET-1"],
      [2, "ASSET-2"],
    ]);

    await laptop.mutation(api.scanSessions.resolveScanNative, {
      sessionId,
      eventId: view!.pending[0]!.eventId,
      tone: "ok",
      message: "Checked out ASSET-1",
    });
    // A second result for the same read is ignored.
    expect(
      await laptop.mutation(api.scanSessions.resolveScanNative, { sessionId, eventId: view!.pending[0]!.eventId, tone: "error", message: "x" }),
    ).toEqual({ ok: false });

    expect((await laptop.query(api.scanSessions.laptopView, { sessionId }))?.pending.map((p) => p.seq)).toEqual([2]);
    const recent = (await phone.query(api.scanSessions.phoneView, { sessionId }))!.recent;
    expect(recent.map((r) => [r.seq, r.tone, r.message])).toEqual([
      [2, null, null],
      [1, "ok", "Checked out ASSET-1"],
    ]);

    const logs = await t.run((ctx) => ctx.db.query("activityLogs").collect());
    expect(logs.filter((l) => l.entityType === "scanSession")).toHaveLength(1);
  });

  test("the secret is never stored, and the code is single-use", async () => {
    const t = await makeT();
    const sessionId = await open(t);
    const row = await t.run((ctx) => ctx.db.query("scanSessions").first());
    expect(JSON.stringify(row)).not.toContain(SECRET);
    expect(row?.secretHash).toBe(await hashPairSecret(SECRET));

    await t.withIdentity(phoneUser).mutation(api.scanSessions.claimNative, { sessionId, secret: SECRET, deviceLabel: "A" });
    expect((await t.run((ctx) => ctx.db.query("scanSessions").first()))?.secretHash).toBeUndefined();
    expect(await t.withIdentity(phoneUser).mutation(api.scanSessions.claimNative, { sessionId, secret: SECRET, deviceLabel: "B" })).toEqual(GONE);
  });

  test("a wrong secret, an unknown session and a malformed secret all get the same answer", async () => {
    const t = await makeT();
    const sessionId = await open(t);
    const phone = t.withIdentity(phoneUser);
    expect(await phone.mutation(api.scanSessions.claimNative, { sessionId, secret: WRONG, deviceLabel: "A" })).toEqual(GONE);
    expect(await phone.mutation(api.scanSessions.claimNative, { sessionId: "nope", secret: SECRET, deviceLabel: "A" })).toEqual(GONE);
    expect(await phone.mutation(api.scanSessions.claimNative, { sessionId, secret: "short", deviceLabel: "A" })).toEqual(GONE);
    // The right code still works after the misses.
    await phone.mutation(api.scanSessions.claimNative, { sessionId, secret: SECRET, deviceLabel: "A" });
  });

  test("an unclaimed code expires after two minutes", async () => {
    const t = await makeT();
    const sessionId = await open(t);
    vi.setSystemTime(T0 + PAIR_CODE_TTL_MS + 1_000);
    // Keep the laptop "seen" so expiry, not laptop_gone, is what ends it.
    await t.withIdentity(laptopUser).mutation(api.scanSessions.heartbeatNative, { sessionId });
    expect(await t.withIdentity(phoneUser).mutation(api.scanSessions.claimNative, { sessionId, secret: SECRET, deviceLabel: "A" })).toEqual(GONE);
    expect(await t.withIdentity(laptopUser).query(api.scanSessions.laptopView, { sessionId })).toMatchObject({ status: "ended" });
  });

  test("a phone in another org, or without warehouse scan, cannot claim", async () => {
    const t = await makeT();
    const sessionId = await open(t);
    expect(await t.withIdentity(otherOrgUser).mutation(api.scanSessions.claimNative, { sessionId, secret: SECRET, deviceLabel: "A" })).toEqual(GONE);
    await expect(
      t.withIdentity(viewerUser).mutation(api.scanSessions.claimNative, { sessionId, secret: SECRET, deviceLabel: "A" }),
    ).rejects.toThrow();
    // Neither used the code up.
    await t.withIdentity(phoneUser).mutation(api.scanSessions.claimNative, { sessionId, secret: SECRET, deviceLabel: "A" });
  });

  test("a laptop user without warehouse scan cannot open a session", async () => {
    const t = await makeT();
    await expect(
      t.withIdentity(viewerUser).mutation(api.scanSessions.createNative, { orgId: ORG, secretHash: await hashPairSecret(SECRET) }),
    ).rejects.toThrow();
    await expect(
      t.withIdentity(laptopUser).mutation(api.scanSessions.createNative, { orgId: "org_2", secretHash: await hashPairSecret(SECRET) }),
    ).rejects.toThrow(/mismatch/);
    await expect(t.withIdentity(laptopUser).mutation(api.scanSessions.createNative, { secretHash: "not-a-hash" })).rejects.toThrow();
  });

  test("agent tokens are refused", async () => {
    const t = await makeT();
    const agent = { subject: "user_laptop", orgId: ORG, akid: "key_1" };
    await expect(
      t.withIdentity(agent).mutation(api.scanSessions.createNative, { secretHash: await hashPairSecret(SECRET) }),
    ).rejects.toThrow(/signed-in user/);
    const sessionId = await open(t);
    expect(await t.withIdentity(agent).query(api.scanSessions.laptopView, { sessionId })).toBeNull();
  });

  test("deny ends the session and the phone sees why", async () => {
    const t = await makeT();
    const sessionId = await open(t);
    await t.withIdentity(phoneUser).mutation(api.scanSessions.claimNative, { sessionId, secret: SECRET, deviceLabel: "A" });
    await t.withIdentity(laptopUser).mutation(api.scanSessions.respondNative, { sessionId, answer: "deny" });
    expect(await t.withIdentity(phoneUser).query(api.scanSessions.phoneView, { sessionId })).toMatchObject({
      status: "ended",
      endWords: "The laptop said no to this phone.",
    });
    await expect(
      t.withIdentity(phoneUser).mutation(api.scanSessions.pushScanNative, { sessionId, clientScanId: "c1", raw: "X" }),
    ).rejects.toThrow(/ended/);
  });

  test("only the laptop owner sees and answers its session; only the paired phone pushes", async () => {
    const t = await makeT();
    const sessionId = await pairActive(t);
    expect(await t.withIdentity(phoneUser).query(api.scanSessions.laptopView, { sessionId })).toBeNull();
    expect(await t.withIdentity(laptopUser).query(api.scanSessions.phoneView, { sessionId })).toBeNull();
    expect(await t.withIdentity(otherOrgUser).query(api.scanSessions.phoneView, { sessionId })).toBeNull();
    await expect(
      t.withIdentity(laptopUser).mutation(api.scanSessions.pushScanNative, { sessionId, clientScanId: "c1", raw: "X" }),
    ).rejects.toThrow(/not found/);
    await expect(
      t.withIdentity(phoneUser).mutation(api.scanSessions.respondNative, { sessionId, answer: "allow" }),
    ).rejects.toThrow(/not found/);
  });

  test("a retried push is the same read", async () => {
    const t = await makeT();
    const sessionId = await pairActive(t);
    const phone = t.withIdentity(phoneUser);
    const a = await phone.mutation(api.scanSessions.pushScanNative, { sessionId, clientScanId: "same", raw: "X" });
    const b = await phone.mutation(api.scanSessions.pushScanNative, { sessionId, clientScanId: "same", raw: "X" });
    expect(a).toEqual(b);
    expect(await t.run((ctx) => ctx.db.query("scanSessionEvents").collect())).toHaveLength(1);
  });

  test("empty and oversized reads are refused", async () => {
    const t = await makeT();
    const sessionId = await pairActive(t);
    const phone = t.withIdentity(phoneUser);
    await expect(phone.mutation(api.scanSessions.pushScanNative, { sessionId, clientScanId: "c1", raw: "   " })).rejects.toThrow(/Invalid/);
    await expect(phone.mutation(api.scanSessions.pushScanNative, { sessionId, clientScanId: "c2", raw: "x".repeat(513) })).rejects.toThrow(/Invalid/);
  });

  test("either side can end it", async () => {
    const t = await makeT();
    const a = await pairActive(t);
    await t.withIdentity(phoneUser).mutation(api.scanSessions.endNative, { sessionId: a });
    expect((await t.withIdentity(laptopUser).query(api.scanSessions.laptopView, { sessionId: a }))?.endWords).toMatch(/ended/);

    const b = await pairActive(t);
    await t.withIdentity(laptopUser).mutation(api.scanSessions.endNative, { sessionId: b });
    expect((await t.withIdentity(phoneUser).query(api.scanSessions.phoneView, { sessionId: b }))?.endWords).toBe(
      "The laptop ended the session.",
    );
    await expect(t.withIdentity(otherOrgUser).mutation(api.scanSessions.endNative, { sessionId: b })).rejects.toThrow(/not found/);
  });

  test("30 minutes without a scan ends an active session", async () => {
    const t = await makeT();
    const sessionId = await pairActive(t);
    const laptop = t.withIdentity(laptopUser);
    // The laptop keeps its page open the whole time.
    for (let m = 1; m <= 31; m++) {
      vi.setSystemTime(T0 + m * 60_000);
      await laptop.mutation(api.scanSessions.heartbeatNative, { sessionId });
    }
    expect(T0 + 31 * 60_000 - T0).toBeGreaterThan(PAIR_IDLE_TTL_MS);
    expect(await t.withIdentity(phoneUser).query(api.scanSessions.phoneView, { sessionId })).toMatchObject({
      status: "ended",
      endWords: "The session ended after 30 minutes without a scan.",
    });
  });

  test("an unanswered request lapses", async () => {
    const t = await makeT();
    const sessionId = await open(t);
    await t.withIdentity(phoneUser).mutation(api.scanSessions.claimNative, { sessionId, secret: SECRET, deviceLabel: "A" });
    vi.setSystemTime(T0 + PAIR_REQUEST_TTL_MS + 1_000);
    await t.withIdentity(laptopUser).mutation(api.scanSessions.heartbeatNative, { sessionId });
    await expect(
      t.withIdentity(laptopUser).mutation(api.scanSessions.respondNative, { sessionId, answer: "allow" }),
    ).rejects.toThrow(/ended/);
  });

  test("the sweep ends a session whose laptop page went quiet, then deletes it a day later", async () => {
    const t = await makeT();
    const sessionId = await pairActive(t);
    await t.withIdentity(phoneUser).mutation(api.scanSessions.pushScanNative, { sessionId, clientScanId: "c1", raw: "X" });

    vi.setSystemTime(T0 + PAIR_LAPTOP_GONE_MS + 1_000);
    expect((await t.withIdentity(phoneUser).query(api.scanSessions.phoneView, { sessionId }))?.status).toBe("ended");
    expect(await t.mutation(internal.scanSessions.sweep, {})).toEqual({ ended: 1, deleted: 0 });
    expect(await t.withIdentity(phoneUser).query(api.scanSessions.phoneView, { sessionId })).toMatchObject({
      endWords: "The laptop page was closed, so the session ended.",
    });

    vi.setSystemTime(T0 + PAIR_LAPTOP_GONE_MS + PAIR_RETENTION_MS + 2_000);
    expect(await t.mutation(internal.scanSessions.sweep, {})).toEqual({ ended: 0, deleted: 1 });
    expect(await t.run((ctx) => ctx.db.query("scanSessions").collect())).toHaveLength(0);
    expect(await t.run((ctx) => ctx.db.query("scanSessionEvents").collect())).toHaveLength(0);
  });

  test("claims are rate-limited per user", async () => {
    const t = await makeT();
    const phone = t.withIdentity(phoneUser);
    let limited = false;
    for (let i = 0; i < 15; i++) {
      try {
        expect(await phone.mutation(api.scanSessions.claimNative, { sessionId: `nope${i}`, secret: SECRET, deviceLabel: "A" })).toEqual(GONE);
      } catch (e) {
        limited = /rate|limit/i.test(String(e)) || limited;
      }
    }
    expect(limited).toBe(true);
  });
});
