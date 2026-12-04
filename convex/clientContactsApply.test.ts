// @vitest-environment node
//
// `clientContactWrites.applyChangesNative` / `undoChangesNative`: the client sheet's Contacts rows save as one
// atomic write with one exact Undo.
import { convexTest, type TestConvex } from "convex-test";
import { register as registerRateLimiter } from "@convex-dev/rate-limiter/test";
import { register as registerShardedCounter } from "@convex-dev/sharded-counter/test";
import { describe, expect, test } from "vitest";
import schema from "./schema";
import { api } from "./_generated/api";

const modules = import.meta.glob("./**/*.ts");
type T = TestConvex<typeof schema>;
type Who = Parameters<T["withIdentity"]>[0];
const ORG = "org_1";
const asUser = { subject: "user_1", orgId: ORG };
const ACTOR = { userId: "user_1", userName: "Alice" };
const NOW = 1_700_000_000_000;

function makeT(): T {
  const t = convexTest(schema, modules);
  registerRateLimiter(t, "rateLimiter");
  registerShardedCounter(t, "shardedCounter");
  return t;
}
async function seed(t: T) {
  await t.run(async (ctx) => {
    await ctx.db.insert("members", { id: "m1", organizationId: ORG, userId: "user_1", role: "owner" });
    await ctx.db.insert("members", { id: "m2", organizationId: ORG, userId: "user_2", role: "owner" });
    await ctx.db.insert("members", { id: "m3", organizationId: ORG, userId: "viewer", role: "viewer" });
    await ctx.db.insert("clients", { id: "c1", organizationId: ORG, name: "Acme", type: "COMPANY", isActive: true } as never);
    await ctx.db.insert("clientContacts", { id: "p1", organizationId: ORG, clientId: "c1", name: "Pat", email: "pat@x.com", isPrimary: true, sortOrder: 0, createdAt: 1, updatedAt: 1 });
    await ctx.db.insert("clientContacts", { id: "p2", organizationId: ORG, clientId: "c1", name: "Sam", role: "PM", isPrimary: false, sortOrder: 1, createdAt: 1, updatedAt: 1 });
  });
}
type Args = { add?: unknown[]; update?: unknown[]; remove?: string[]; primaryId?: string };
const apply = (t: T, a: Args, auditId = "u1", who: Who = asUser, clientId = "c1") =>
  t.withIdentity(who).mutation(api.clientContactWrites.applyChangesNative, { orgId: ORG, clientId, add: [], update: [], remove: [], ...a, now: NOW, actor: ACTOR, auditId } as never);
const undo = (t: T, who: Who = asUser) =>
  t.withIdentity(who).mutation(api.clientContactWrites.undoChangesNative, { orgId: ORG, clientId: "c1", auditId: "u1", now: NOW + 1, actor: ACTOR });
const rows = (t: T) => t.run(async (ctx) => (await ctx.db.query("clientContacts").collect()).map(({ _id, _creationTime, updatedAt, ...r }) => (void _id, void _creationTime, void updatedAt, r)).sort((a, b) => a.id.localeCompare(b.id)));

describe("clientContactWrites.applyChangesNative", () => {
  test("adds, edits (set and clear), removes and moves the primary in one write", async () => {
    const t = makeT();
    await seed(t);
    const r = await apply(t, {
      add: [{ id: "p3", name: "Kim", phone: "0400" }],
      update: [{ contactId: "p2", set: { email: "sam@x.com" }, clear: ["role"] }],
      remove: ["p1"],
      primaryId: "p3",
    });
    expect(r.changed).toBe(true);
    const all = await rows(t);
    expect(all.map((x) => x.id)).toEqual(["p2", "p3"]);
    expect(all[0]).toMatchObject({ email: "sam@x.com", isPrimary: false });
    expect(all[0]).not.toHaveProperty("role");
    expect(all[1]).toMatchObject({ name: "Kim", isPrimary: true });
  });

  test("removing the primary promotes the next; a no-op writes nothing", async () => {
    const t = makeT();
    await seed(t);
    await apply(t, { remove: ["p1"] });
    expect((await rows(t))[0]).toMatchObject({ id: "p2", isPrimary: true });
    expect(await apply(t, {}, "u2")).toEqual({ changed: false });
  });

  test("refuses the floor, a foreign contact, a viewer and another org", async () => {
    const t = makeT();
    await seed(t);
    await expect(apply(t, { add: [{ id: "p3" }] })).rejects.toThrow(/at least a name/);
    await expect(apply(t, { update: [{ contactId: "p1", set: {}, clear: ["name", "email"] }] })).rejects.toThrow(/at least a name/);
    await expect(apply(t, { remove: ["nope"] })).rejects.toThrow(/not on this client/);
    await expect(apply(t, { remove: ["p1"] }, "u9", { subject: "viewer", orgId: ORG })).rejects.toThrow(/permission/i);
    await expect(apply(t, { remove: ["p1"] }, "u9", { subject: "user_1", orgId: "org_2" })).rejects.toThrow();
    expect((await rows(t)).length).toBe(2);
  });
});

describe("clientContactWrites.undoChangesNative", () => {
  const change: Args = {
    add: [{ id: "p3", name: "Kim" }], update: [{ contactId: "p2", set: { email: "sam@x.com" }, clear: ["role"] }], remove: ["p1"], primaryId: "p3",
  };

  test("restores exactly what the save changed, once, for its author", async () => {
    const t = makeT();
    await seed(t);
    const before = await rows(t);
    await apply(t, change);
    await expect(undo(t, { subject: "user_2", orgId: ORG })).rejects.toThrow(/Only the person/);
    await undo(t);
    expect(await rows(t)).toEqual(before);
    await expect(undo(t)).rejects.toThrow(/already undone/);
  });

  test("refuses, changing nothing, after a later edit", async () => {
    const t = makeT();
    await seed(t);
    await apply(t, change);
    await apply(t, { update: [{ contactId: "p3", set: { name: "Kimberly" }, clear: [] }] }, "u2");
    const after = await rows(t);
    await expect(undo(t)).rejects.toThrow(/changed since/);
    expect(await rows(t)).toEqual(after);
  });

  test("refuses when the primary moved since", async () => {
    const t = makeT();
    await seed(t);
    await apply(t, change);
    await apply(t, { primaryId: "p2" }, "u2");
    await expect(undo(t)).rejects.toThrow(/changed since/);
  });
});
