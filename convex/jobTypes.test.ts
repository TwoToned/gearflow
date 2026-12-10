// @vitest-environment node
//
// Job types (Settings → Job types): an org adds, renames and removes the types a job is given. The built-ins are
// code defaults; an org's rows hold only overrides and its own types. A job stores the KEY, so a rename changes every
// job; a removed type stays on the jobs that have it but can't be given to another. Every write has an exact Undo.
import { convexTest, type TestConvex } from "convex-test";
import { register as registerRateLimiter } from "@convex-dev/rate-limiter/test";
import { describe, expect, test } from "vitest";
import schema from "./schema";
import { api } from "./_generated/api";

const modules = import.meta.glob("./**/*.ts");
type T = TestConvex<typeof schema>;
type Who = Parameters<T["withIdentity"]>[0];
const ORG = "org_1";
const USER = "user_1";
const asUser: Who = { subject: USER, orgId: ORG };
const asOther: Who = { subject: "user_2", orgId: ORG };
const ACTOR = { userId: USER, userName: "Alice" };
const ACTOR2 = { userId: "user_2", userName: "Bob" };
const NOW = Date.now();
const KEY = "custom_abcdefghij1234567890";

function makeT(): T {
  const t = convexTest(schema, modules);
  registerRateLimiter(t, "rateLimiter");
  return t;
}
async function seed(t: T, role = "owner") {
  await t.run(async (ctx) => {
    await ctx.db.insert("members", { id: "m1", organizationId: ORG, userId: USER, role });
    await ctx.db.insert("members", { id: "m2", organizationId: ORG, userId: "user_2", role: "owner" });
    await ctx.db.insert("members", { id: "mx", organizationId: "org_2", userId: "user_x", role: "owner" });
  });
}
const list = (t: T, who: Who = asUser, orgId = ORG) => t.withIdentity(who).query(api.jobTypes.list, { orgId });
const add = (t: T, label: string, over: { key?: string; auditId?: string; who?: Who } = {}) =>
  t.withIdentity(over.who ?? asUser).mutation(api.jobTypes.createNative, {
    orgId: ORG, key: over.key ?? KEY, label, actor: ACTOR, auditId: over.auditId ?? "a-add", now: NOW,
  });
const update = (t: T, key: string, change: { label?: string; archived?: boolean }, auditId = "a-up", who: Who = asUser, actor = ACTOR) =>
  t.withIdentity(who).mutation(api.jobTypes.updateNative, { orgId: ORG, key, ...change, actor, auditId, now: NOW });
const undoUpdate = (t: T, key: string, auditId = "a-up", who: Who = asUser, actor = ACTOR) =>
  t.withIdentity(who).mutation(api.jobTypes.undoUpdateNative, { orgId: ORG, key, auditId, now: NOW + 1, actor });
const undoAdd = (t: T, key = KEY, auditId = "a-add") =>
  t.withIdentity(asUser).mutation(api.jobTypes.undoCreateNative, { orgId: ORG, key, auditId, now: NOW + 1, actor: ACTOR });
const labelOf = async (t: T, key: string) => (await list(t)).find((x) => x.key === key);
const createJob = (t: T, id: string, type?: string) =>
  t.withIdentity(asUser).mutation(api.projectWrites.createNative, {
    id, organizationId: ORG, projectNumber: `P-${id}`, name: "Gig", ...(type ? { type } : {}), actor: ACTOR, auditId: `log-${id}`,
  });
const editJob = (t: T, id: string, type: string, auditId = `edit-${id}`) =>
  t.withIdentity(asUser).mutation(api.projectWrites.updateNative, { id, orgId: ORG, set: { type }, clear: [], actor: ACTOR, auditId, now: NOW });

describe("list", () => {
  test("an org with no rows reads the nine built-ins in their shipped order", async () => {
    const t = makeT();
    await seed(t);
    const types = await list(t);
    expect(types.map((x) => x.label)).toEqual(["Dry hire", "Wet hire", "Installation", "Tour", "Corporate", "Theatre", "Festival", "Conference", "Other"]);
    expect(types.every((x) => x.builtin && !x.archived)).toBe(true);
  });

  test("another org's changes never show", async () => {
    const t = makeT();
    await seed(t);
    await add(t, "Wedding");
    const theirs = await list(t, { subject: "user_x", orgId: "org_2" }, "org_2");
    expect(theirs.some((x) => x.label === "Wedding")).toBe(false);
    await expect(list(t, { subject: "user_x", orgId: "org_2" }, ORG)).rejects.toThrow(/organization/i);
  });
});

describe("add", () => {
  test("adds a custom type after the built-ins; its Undo deletes it while nothing uses it", async () => {
    const t = makeT();
    await seed(t);
    expect(await add(t, "  Wedding   party ")).toEqual({ key: KEY });
    const types = await list(t);
    expect(types.at(-1)).toEqual({ key: KEY, label: "Wedding party", archived: false, builtin: false });
    await undoAdd(t);
    expect(await labelOf(t, KEY)).toBeUndefined();
    await expect(undoAdd(t)).rejects.toMatchObject({ data: { code: "ALREADY_UNDONE" } });
  });

  test("refuses a duplicate name (any case), an empty name, a built-in or malformed key, and below orgSettings:update", async () => {
    const t = makeT();
    await seed(t);
    await expect(add(t, "dry HIRE")).rejects.toMatchObject({ data: { code: "INVALID_FIELD" } });
    await expect(add(t, "   ")).rejects.toMatchObject({ data: { code: "INVALID_FIELD" } });
    await expect(add(t, "x".repeat(41))).rejects.toMatchObject({ data: { code: "INVALID_FIELD" } });
    await expect(add(t, "Wedding", { key: "DRY_HIRE" })).rejects.toMatchObject({ data: { code: "INVALID_FIELD" } });
    await expect(add(t, "Wedding", { key: "custom_X!" })).rejects.toMatchObject({ data: { code: "INVALID_FIELD" } });
    await add(t, "Wedding");
    await expect(add(t, "Gala", { auditId: "a2" })).rejects.toMatchObject({ data: { code: "INVALID_FIELD" } }); // key reused
    const v = makeT();
    await seed(v, "viewer");
    await expect(add(v, "Wedding")).rejects.toThrow();
  });

  test("the Undo of an add refuses once a job uses the type, or once it was renamed", async () => {
    const t = makeT();
    await seed(t);
    await add(t, "Wedding");
    await createJob(t, "p1", KEY);
    await expect(undoAdd(t)).rejects.toMatchObject({ data: { code: "IN_USE" } });
    expect((await labelOf(t, KEY))?.label).toBe("Wedding");

    const u = makeT();
    await seed(u);
    await add(u, "Wedding");
    await update(u, KEY, { label: "Weddings" });
    await expect(undoAdd(u)).rejects.toMatchObject({ data: { code: "CHANGED_SINCE" } });
  });
});

describe("rename / remove / restore", () => {
  test("renaming a built-in changes its label for every job, and the Undo puts the name back", async () => {
    const t = makeT();
    await seed(t);
    await createJob(t, "p1", "DRY_HIRE");
    expect(await update(t, "DRY_HIRE", { label: "Dry hire only" })).toEqual({ key: "DRY_HIRE", changed: true });
    expect((await labelOf(t, "DRY_HIRE"))?.label).toBe("Dry hire only");
    const job = await t.run(async (ctx) => ctx.db.query("projects").withIndex("by_cuid", (q) => q.eq("id", "p1")).first());
    expect(job?.type).toBe("DRY_HIRE"); // the job stores the key; nothing to migrate
    await undoUpdate(t, "DRY_HIRE");
    expect((await labelOf(t, "DRY_HIRE"))?.label).toBe("Dry hire");
  });

  test("a rename to the same name changes nothing; to another type's name is refused", async () => {
    const t = makeT();
    await seed(t);
    expect(await update(t, "TOUR", { label: "Tour" })).toEqual({ key: "TOUR", changed: false });
    await expect(update(t, "TOUR", { label: "festival" })).rejects.toMatchObject({ data: { code: "INVALID_FIELD" } });
  });

  test("removing a type keeps it on jobs that have it but refuses it for any other job; restore brings it back", async () => {
    const t = makeT();
    await seed(t);
    await createJob(t, "p1", "TOUR");
    await createJob(t, "p2", "THEATRE");
    await update(t, "TOUR", { archived: true });
    expect((await labelOf(t, "TOUR"))?.archived).toBe(true);

    // The job that has it keeps it, even through an edit that re-sends it.
    await editJob(t, "p1", "TOUR");
    await expect(editJob(t, "p2", "TOUR")).rejects.toMatchObject({ data: { code: "JOB_TYPE_REMOVED" } });
    await expect(createJob(t, "p3", "TOUR")).rejects.toMatchObject({ data: { code: "JOB_TYPE_REMOVED" } });

    await update(t, "TOUR", { archived: false }, "a-restore");
    await editJob(t, "p2", "TOUR", "edit-p2b");
  });

  test("a job's type must be in the org's list: an unknown key or another org's type is refused", async () => {
    const t = makeT();
    await seed(t);
    await expect(createJob(t, "p1", "WEDDING")).rejects.toMatchObject({ data: { code: "JOB_TYPE_UNKNOWN" } });
    await t.run(async (ctx) => ctx.db.insert("jobTypes", { organizationId: "org_2", key: KEY, label: "Theirs" }));
    await expect(createJob(t, "p2", KEY)).rejects.toMatchObject({ data: { code: "JOB_TYPE_UNKNOWN" } });
    await createJob(t, "p3"); // no type is fine
  });

  test("the last type in the list can't be removed", async () => {
    const t = makeT();
    await seed(t);
    const keys = (await list(t)).map((x) => x.key);
    for (const [i, key] of keys.slice(0, -1).entries()) await update(t, key, { archived: true }, `a-${i}`);
    await expect(update(t, keys.at(-1)!, { archived: true }, "a-last")).rejects.toMatchObject({ data: { code: "LAST_JOB_TYPE" } });
  });

  test("restoring refuses when another type took its name meanwhile", async () => {
    const t = makeT();
    await seed(t);
    await update(t, "TOUR", { archived: true });
    await add(t, "Tour", { auditId: "a-add" });
    await expect(update(t, "TOUR", { archived: false }, "a-restore")).rejects.toMatchObject({ data: { code: "INVALID_FIELD" } });
  });

  test("the Undo is the author's, once, and refuses if the type changed since", async () => {
    const t = makeT();
    await seed(t);
    await update(t, "CORPORATE", { label: "Corporate events" });
    await expect(undoUpdate(t, "CORPORATE", "a-up", asOther, ACTOR2)).rejects.toMatchObject({ data: { code: "NOT_AUTHOR" } });
    await update(t, "CORPORATE", { label: "Corp" }, "a-up2");
    await expect(undoUpdate(t, "CORPORATE")).rejects.toMatchObject({ data: { code: "CHANGED_SINCE" } });
    await undoUpdate(t, "CORPORATE", "a-up2");
    await expect(undoUpdate(t, "CORPORATE", "a-up2")).rejects.toMatchObject({ data: { code: "ALREADY_UNDONE" } });
    expect((await labelOf(t, "CORPORATE"))?.label).toBe("Corporate events");
  });
});

describe("paperwork", () => {
  test("a paperwork rule can be set for an org's own type, never an unknown one", async () => {
    const t = makeT();
    await seed(t);
    await add(t, "Wedding");
    await t.withIdentity(asUser).mutation(api.jobTypePaperwork.setNative, {
      orgId: ORG, projectType: KEY, categories: ["CONTRACT"], actor: ACTOR, auditId: "pw1", now: NOW,
    });
    await expect(t.withIdentity(asUser).mutation(api.jobTypePaperwork.setNative, {
      orgId: ORG, projectType: "WEDDING", categories: ["CONTRACT"], actor: ACTOR, auditId: "pw2", now: NOW,
    })).rejects.toMatchObject({ data: { code: "JOB_TYPE_UNKNOWN" } });
    // ...and the paperwork rule now pins the type: its add can't be undone.
    await expect(undoAdd(t)).rejects.toMatchObject({ data: { code: "IN_USE" } });
  });
});
