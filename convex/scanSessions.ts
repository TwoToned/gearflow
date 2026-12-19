import { v, ConvexError } from "convex/values";
import { createId } from "@paralleldrive/cuid2";
import { internalMutation, type MutationCtx, type QueryCtx } from "./_generated/server";
import type { Doc } from "./_generated/dataModel";
import { getAuthContext, requireOrgPermission, resolveActor } from "./lib/auth";
import { assertWritesEnabled } from "./lib/writeGuard";
import { enforceBrowserWriteLimit, enforceScanPairClaimLimit } from "./lib/rateLimiter";
import { writeActivityLog } from "./lib/audit";
import type { AgentOpsAnnotations } from "./lib/agentOps";
import {
  END_WORDS,
  PAIR_CODE_TTL_MS,
  PAIR_DEVICE_LABEL_MAX,
  PAIR_HASH_PATTERN,
  PAIR_LAPTOP_GONE_MS,
  PAIR_PENDING_LIMIT,
  PAIR_RAW_MAX,
  PAIR_RECENT_LIMIT,
  PAIR_RESULT_MESSAGE_MAX,
  PAIR_RETENTION_MS,
  PAIR_SECRET_PATTERN,
  cleanDeviceLabel,
  effectiveStatus,
  hashPairSecret,
  sameDigest,
  type ScanSessionEndReason,
} from "./lib/scanPairing";
import { mutation, query } from "./lib/functions";

/**
 * Phone as scanner (desktop app spec, phase 1; FEATUREDOCS/85).
 *
 * A laptop page (any `ScanDock`) opens a session and shows a QR holding `/pair/<sessionId>#<secret>`. A phone signed
 * in to the SAME org with `warehouse:scan` claims it with the secret; the laptop user then allows that phone BY NAME.
 * Only then does each phone read become one `scanSessionEvents` row. The laptop page consumes the rows in `seq` order
 * through its OWN scan path (the dock's `onScan`, the same one a USB wedge uses, with the laptop user's permissions)
 * and writes back a short result the phone shows. The phone sends raw values only and reads back only those results,
 * so it can do nothing the laptop session couldn't, and no tenant data reaches it.
 *
 * Every function needs a real browser user (`kind: "user"`): agent and service tokens are refused, the same stance
 * as the device-bound scan replay (`scanIntake`). Timings and the effective state are `lib/scanPairing.ts`.
 */

const DENIED = "Phone pairing is bound to a signed-in browser user and a one-time QR secret; agent and service tokens are rejected.";
export const agentOps: AgentOpsAnnotations = {
  createNative: { agentAccess: "denied", reason: DENIED },
  claimNative: { agentAccess: "denied", reason: DENIED },
  respondNative: { agentAccess: "denied", reason: DENIED },
  heartbeatNative: { agentAccess: "denied", reason: DENIED },
  endNative: { agentAccess: "denied", reason: DENIED },
  pushScanNative: { agentAccess: "denied", reason: DENIED },
  resolveScanNative: { agentAccess: "denied", reason: DENIED },
  laptopView: { agentAccess: "denied", reason: DENIED },
  phoneView: { agentAccess: "denied", reason: DENIED },
};

/** One message for every way a claim can fail, so a guess learns nothing about which sessions exist. */
export const CODE_GONE = "This code has expired or was already used. Show a new code on the laptop.";
const NOT_OPEN = "This scan session has ended.";

type Session = Doc<"scanSessions">;
type Ctx = QueryCtx | MutationCtx;

async function requireBrowserUser(ctx: Ctx): Promise<{ userId: string; orgId: string }> {
  const auth = await getAuthContext(ctx);
  if (!auth || auth.kind !== "user") throw new ConvexError("Unauthorized: a signed-in user is required.");
  if (!auth.orgId) throw new ConvexError("Forbidden: no active organization.");
  return { userId: auth.userId, orgId: auth.orgId };
}

/**
 * `warehouse:scan` on the caller's own member row. Every caller here has already passed `requireBrowserUser`, which
 * refuses agent and service tokens, so this check never admits an agent (the "agent tokens are refused" test pins it).
 * The action is a constant, not a literal, so the API registry's static guard reader (which cannot see
 * `requireBrowserUser`) classifies these functions as it does `scanIntake`: not agent-reachable, `agentOps` denied.
 */
const SCAN_ACTION = "scan";
async function requireWarehouseScan(ctx: Ctx, orgId: string): Promise<void> {
  await requireOrgPermission(ctx, orgId, "warehouse", SCAN_ACTION);
}

async function sessionById(ctx: Ctx, id: string): Promise<Session | null> {
  return await ctx.db.query("scanSessions").withIndex("by_cuid", (q) => q.eq("id", id)).unique();
}

/** For a query: the session if the caller is its laptop owner (`owner`) or its paired phone (`phone`), else null. */
async function readableSession(ctx: QueryCtx, sessionId: string, side: "owner" | "phone"): Promise<Session | null> {
  const auth = await getAuthContext(ctx);
  if (!auth || auth.kind !== "user") return null;
  const session = await sessionById(ctx, sessionId);
  if (!session || session.organizationId !== auth.orgId) return null;
  const who = side === "owner" ? session.ownerUserId : session.phoneUserId;
  return who === auth.userId ? session : null;
}

/** The words for an ended session (the reason the clocks give, else the one stored), or null while it is open. */
function endWordsFor(session: Session, eff: ReturnType<typeof effectiveStatus>): string | null {
  if (eff.status !== "ended") return null;
  const reason = eff.reason ?? session.endReason ?? null;
  return reason ? END_WORDS[reason] : NOT_OPEN;
}

/** The laptop user's own session, in their active org. */
async function ownSession(ctx: Ctx, sessionId: string): Promise<{ session: Session; userId: string }> {
  const me = await requireBrowserUser(ctx);
  const session = await sessionById(ctx, sessionId);
  if (!session || session.organizationId !== me.orgId || session.ownerUserId !== me.userId) {
    throw new ConvexError("Scan session not found.");
  }
  return { session, userId: me.userId };
}

/** The phone that claimed the session, in the same org, still holding warehouse scan. */
async function phoneSession(ctx: Ctx, sessionId: string): Promise<Session> {
  const me = await requireBrowserUser(ctx);
  const session = await sessionById(ctx, sessionId);
  if (!session || session.organizationId !== me.orgId || session.phoneUserId !== me.userId) {
    throw new ConvexError("Scan session not found.");
  }
  await requireWarehouseScan(ctx, session.organizationId);
  return session;
}

async function endSession(ctx: MutationCtx, session: Session, reason: ScanSessionEndReason, now: number): Promise<void> {
  if (session.status === "ended") return;
  await ctx.db.patch(session._id, { status: "ended", endReason: reason, endedAt: now, secretHash: undefined });
}

/** Persist a time-based end the clocks already imply, and say whether the session is still open. */
async function settle(ctx: MutationCtx, session: Session, now: number): Promise<boolean> {
  const eff = effectiveStatus(session, now);
  if (eff.status !== "ended") return true;
  if (session.status !== "ended") await endSession(ctx, session, eff.reason ?? "expired", now);
  return false;
}

/** Laptop: open a session and get the id for its QR. The browser keeps the secret; only its SHA-256 is sent. */
export const createNative = mutation({
  args: { orgId: v.optional(v.string()), secretHash: v.string() },
  returns: v.object({ sessionId: v.string(), expiresAt: v.number() }),
  handler: async (ctx, a) => {
    await assertWritesEnabled(ctx, "scan-sessions");
    await enforceBrowserWriteLimit(ctx);
    const me = await requireBrowserUser(ctx);
    if (a.orgId !== undefined && a.orgId !== me.orgId) throw new ConvexError("Forbidden: organization mismatch.");
    await requireWarehouseScan(ctx, me.orgId);
    if (!PAIR_HASH_PATTERN.test(a.secretHash)) throw new ConvexError("Invalid pairing code.");
    const now = Date.now();
    const actor = await resolveActor(ctx, { userId: me.userId, userName: me.userId });
    const id = createId();
    const expiresAt = now + PAIR_CODE_TTL_MS;
    await ctx.db.insert("scanSessions", {
      id,
      organizationId: me.orgId,
      ownerUserId: me.userId,
      ownerName: actor.userName,
      secretHash: a.secretHash,
      status: "waiting",
      nextSeq: 1,
      createdAt: now,
      expiresAt,
      lastActivityAt: now,
      laptopSeenAt: now,
    });
    return { sessionId: id, expiresAt };
  },
});

/**
 * Phone: claim a laptop's code. Single-use; the laptop must still allow this phone by name.
 *
 * A wrong, unknown, used or expired code RETURNS `{ ok: false }` (one message for all of them) instead of throwing:
 * a throw would roll back the rate-limit token too, and the limit is what stops a guess loop.
 */
export const claimNative = mutation({
  args: { sessionId: v.string(), secret: v.string(), deviceLabel: v.string() },
  returns: v.union(v.object({ ok: v.literal(true) }), v.object({ ok: v.literal(false), message: v.string() })),
  handler: async (ctx, a) => {
    await assertWritesEnabled(ctx, "scan-sessions");
    const me = await requireBrowserUser(ctx);
    await enforceScanPairClaimLimit(ctx);
    const gone = { ok: false as const, message: CODE_GONE };
    if (!PAIR_SECRET_PATTERN.test(a.secret) || a.deviceLabel.length > PAIR_DEVICE_LABEL_MAX * 4) return gone;
    const session = await sessionById(ctx, a.sessionId);
    const now = Date.now();
    if (!session || session.organizationId !== me.orgId || !session.secretHash) return gone;
    if (!sameDigest(await hashPairSecret(a.secret), session.secretHash)) return gone;
    if (effectiveStatus(session, now).status !== "waiting") return gone;
    // Same org AND warehouse scan, checked on the phone's own member row.
    await requireWarehouseScan(ctx, session.organizationId);
    const actor = await resolveActor(ctx, { userId: me.userId, userName: me.userId });
    await ctx.db.patch(session._id, {
      status: "requested",
      secretHash: undefined,
      phoneUserId: me.userId,
      phoneUserName: actor.userName,
      phoneDeviceLabel: cleanDeviceLabel(a.deviceLabel),
      requestedAt: now,
      lastActivityAt: now,
    });
    return { ok: true as const };
  },
});

/** Laptop: allow or refuse the phone that claimed the code. Nothing flows until Allow. */
export const respondNative = mutation({
  args: { sessionId: v.string(), answer: v.union(v.literal("allow"), v.literal("deny")) },
  returns: v.object({ status: v.union(v.literal("active"), v.literal("ended")) }),
  handler: async (ctx, a) => {
    await assertWritesEnabled(ctx, "scan-sessions");
    await enforceBrowserWriteLimit(ctx);
    const { session, userId } = await ownSession(ctx, a.sessionId);
    const now = Date.now();
    if (!(await settle(ctx, session, now)) || session.status !== "requested") throw new ConvexError(NOT_OPEN);
    if (a.answer === "deny") {
      await endSession(ctx, session, "denied", now);
      return { status: "ended" as const };
    }
    await requireWarehouseScan(ctx, session.organizationId);
    await ctx.db.patch(session._id, { status: "active", activatedAt: now, lastActivityAt: now, laptopSeenAt: now });
    const actor = await resolveActor(ctx, { userId, userName: userId });
    await writeActivityLog(ctx, {
      id: createId(),
      organizationId: session.organizationId,
      action: "UPDATE",
      entityType: "scanSession",
      entityId: session.id,
      entityName: "Phone scanner",
      userId: actor.userId,
      userName: actor.userName,
      summary: `Allowed ${session.phoneUserName ?? "a phone"} (${session.phoneDeviceLabel ?? "phone"}) to scan for this window`,
      details: { phoneUserId: session.phoneUserId, phoneDeviceLabel: session.phoneDeviceLabel },
      createdAt: now,
    });
    return { status: "active" as const };
  },
});

/** Laptop: "this page is still open". Also ends a session whose time is up, so both screens see it at once. */
export const heartbeatNative = mutation({
  args: { sessionId: v.string() },
  returns: v.object({ open: v.boolean() }),
  handler: async (ctx, a) => {
    await enforceBrowserWriteLimit(ctx);
    const { session } = await ownSession(ctx, a.sessionId);
    const now = Date.now();
    // The laptop is calling, so it is not gone: judge the other clocks only.
    const open = await settle(ctx, { ...session, laptopSeenAt: now }, now);
    if (open) await ctx.db.patch(session._id, { laptopSeenAt: now });
    return { open };
  },
});

/** Either side: end the session. Idempotent. */
export const endNative = mutation({
  args: { sessionId: v.string() },
  returns: v.object({ ok: v.boolean() }),
  handler: async (ctx, a) => {
    await enforceBrowserWriteLimit(ctx);
    const me = await requireBrowserUser(ctx);
    const session = await sessionById(ctx, a.sessionId);
    if (!session || session.organizationId !== me.orgId) throw new ConvexError("Scan session not found.");
    const reason: ScanSessionEndReason | null =
      session.ownerUserId === me.userId ? "ended_by_laptop" : session.phoneUserId === me.userId ? "ended_by_phone" : null;
    if (!reason) throw new ConvexError("Scan session not found.");
    await endSession(ctx, session, reason, Date.now());
    return { ok: true };
  },
});

/** Phone: send one read. A retried send (same `clientScanId`) is the same event. */
export const pushScanNative = mutation({
  args: { sessionId: v.string(), clientScanId: v.string(), raw: v.string() },
  returns: v.object({ seq: v.number() }),
  handler: async (ctx, a) => {
    await assertWritesEnabled(ctx, "scan-sessions");
    await enforceBrowserWriteLimit(ctx);
    const raw = a.raw.trim();
    if (!raw || raw.length > PAIR_RAW_MAX || !a.clientScanId || a.clientScanId.length > 64) throw new ConvexError("Invalid scan.");
    const session = await phoneSession(ctx, a.sessionId);
    const dupe = await ctx.db
      .query("scanSessionEvents")
      .withIndex("by_sessionId_clientScanId", (q) => q.eq("sessionId", session.id).eq("clientScanId", a.clientScanId))
      .first();
    if (dupe) return { seq: dupe.seq };
    const now = Date.now();
    const eff = effectiveStatus(session, now);
    if (eff.status !== "active") throw new ConvexError(NOT_OPEN);
    const seq = session.nextSeq;
    await ctx.db.patch(session._id, { nextSeq: seq + 1, lastActivityAt: now });
    await ctx.db.insert("scanSessionEvents", {
      id: createId(),
      organizationId: session.organizationId,
      sessionId: session.id,
      seq,
      clientScanId: a.clientScanId,
      raw,
      scannedAt: now,
    });
    return { seq };
  },
});

const toneV = v.union(v.literal("ok"), v.literal("warn"), v.literal("error"));

/** Laptop: record what its own scan path made of one read; the phone shows it. Once per event. */
export const resolveScanNative = mutation({
  args: { sessionId: v.string(), eventId: v.string(), tone: toneV, message: v.string() },
  returns: v.object({ ok: v.boolean() }),
  handler: async (ctx, a) => {
    await enforceBrowserWriteLimit(ctx);
    const { session } = await ownSession(ctx, a.sessionId);
    const event = await ctx.db.query("scanSessionEvents").withIndex("by_cuid", (q) => q.eq("id", a.eventId)).unique();
    if (!event || event.sessionId !== session.id || event.organizationId !== session.organizationId) {
      throw new ConvexError("Scan not found.");
    }
    if (event.consumedAt !== undefined) return { ok: false };
    const message = a.message.replace(/\s+/g, " ").trim().slice(0, PAIR_RESULT_MESSAGE_MAX);
    await ctx.db.patch(event._id, { resultTone: a.tone, resultMessage: message, consumedAt: Date.now() });
    return { ok: true };
  },
});

const pendingV = v.object({ eventId: v.string(), seq: v.number(), raw: v.string() });

/** Laptop: its session as it stands, and the reads still to run through its scan path (oldest first). */
export const laptopView = query({
  args: { sessionId: v.string() },
  returns: v.union(
    v.null(),
    v.object({
      status: v.union(v.literal("waiting"), v.literal("requested"), v.literal("active"), v.literal("ended")),
      endWords: v.union(v.string(), v.null()),
      expiresAt: v.number(),
      phoneUserName: v.union(v.string(), v.null()),
      phoneDeviceLabel: v.union(v.string(), v.null()),
      pending: v.array(pendingV),
    }),
  ),
  handler: async (ctx, a) => {
    const session = await readableSession(ctx, a.sessionId, "owner");
    if (!session) return null;
    // The laptop is the one reading, so it is not gone (a closed page is the sweep's to record).
    const now = Date.now();
    const eff = effectiveStatus({ ...session, laptopSeenAt: now }, now);
    const pending =
      eff.status === "active"
        ? await ctx.db
            .query("scanSessionEvents")
            .withIndex("by_sessionId_consumedAt_seq", (q) => q.eq("sessionId", session.id).eq("consumedAt", undefined))
            .take(PAIR_PENDING_LIMIT)
        : [];
    return {
      status: eff.status,
      endWords: endWordsFor(session, eff),
      expiresAt: session.expiresAt,
      phoneUserName: session.phoneUserName ?? null,
      phoneDeviceLabel: session.phoneDeviceLabel ?? null,
      pending: pending.map((e) => ({ eventId: e.id, seq: e.seq, raw: e.raw })),
    };
  },
});

const recentV = v.object({
  clientScanId: v.string(),
  seq: v.number(),
  raw: v.string(),
  tone: v.union(toneV, v.null()),
  message: v.union(v.string(), v.null()),
});

/** Phone: whether it may scan yet, whose laptop it is scanning for, and its last results (newest first). */
export const phoneView = query({
  args: { sessionId: v.string() },
  returns: v.union(
    v.null(),
    v.object({
      status: v.union(v.literal("waiting"), v.literal("requested"), v.literal("active"), v.literal("ended")),
      endWords: v.union(v.string(), v.null()),
      ownerName: v.string(),
      recent: v.array(recentV),
    }),
  ),
  handler: async (ctx, a) => {
    const session = await readableSession(ctx, a.sessionId, "phone");
    if (!session) return null;
    const eff = effectiveStatus(session, Date.now());
    const recent = await ctx.db
      .query("scanSessionEvents")
      .withIndex("by_sessionId_seq", (q) => q.eq("sessionId", session.id))
      .order("desc")
      .take(PAIR_RECENT_LIMIT);
    return {
      status: eff.status,
      endWords: endWordsFor(session, eff),
      ownerName: session.ownerName,
      recent: recent.map((e) => ({
        clientScanId: e.clientScanId,
        seq: e.seq,
        raw: e.raw,
        tone: e.resultTone ?? null,
        message: e.resultMessage ?? null,
      })),
    };
  },
});

const SWEEP_BATCH = 100;

/**
 * Cron (every minute): end open sessions whose laptop page went quiet, so the phone sees it, and delete ended
 * sessions and their reads after `PAIR_RETENTION_MS`. Bounded per tick; whatever is left goes next tick.
 */
export const sweep = internalMutation({
  args: {},
  returns: v.object({ ended: v.number(), deleted: v.number() }),
  handler: async (ctx) => {
    const now = Date.now();
    let ended = 0;
    for (const status of ["waiting", "requested", "active"] as const) {
      const gone = await ctx.db
        .query("scanSessions")
        .withIndex("by_status_laptopSeenAt", (q) => q.eq("status", status).lt("laptopSeenAt", now - PAIR_LAPTOP_GONE_MS))
        .take(SWEEP_BATCH);
      for (const s of gone) {
        await endSession(ctx, s, "laptop_gone", now);
        ended++;
      }
    }
    const old = await ctx.db
      .query("scanSessions")
      .withIndex("by_status_endedAt", (q) => q.eq("status", "ended").lt("endedAt", now - PAIR_RETENTION_MS))
      .take(SWEEP_BATCH);
    let deleted = 0;
    for (const s of old) {
      const events = await ctx.db.query("scanSessionEvents").withIndex("by_sessionId_seq", (q) => q.eq("sessionId", s.id)).take(500);
      for (const e of events) await ctx.db.delete(e._id);
      // A session with more reads than one batch keeps its row until the next tick clears the rest.
      if (events.length < 500) {
        await ctx.db.delete(s._id);
        deleted++;
      }
    }
    return { ended, deleted };
  },
});
