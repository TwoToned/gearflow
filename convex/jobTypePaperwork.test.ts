// @vitest-environment node
//
// Job paperwork (owner decision 2026-12-02): each job TYPE lists the FILE categories it requires, and the job's
// Overview readiness reads the list against the job's Files. The write is one audit row with an exact, ids-only Undo;
// the verdict is derived on read (`projectReadiness.forProject`), never stored.
import { convexTest, type TestConvex } from "convex-test";
import { register as registerRateLimiter } from "@convex-dev/rate-limiter/test";
import { afterEach, describe, expect, test, vi } from "vitest";
import schema from "./schema";
import { api } from "./_generated/api";

const modules = import.meta.glob("./**/*.ts");
type T = TestConvex<typeof schema>;
type Who = Parameters<T["withIdentity"]>[0];
const ORG = "org_1";
const USER = "user_1";
const asUser: Who = { subject: USER, orgId: ORG };
const ACTOR = { userId: USER, userName: "Alice" };
const NOW = Date.now();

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
const rows = (t: T) => t.run(async (ctx) => ctx.db.query("jobTypePaperwork").collect());
const set = (t: T, projectType: string, categories: string[], over: { auditId?: string; who?: Who; orgId?: string } = {}) =>
  t.withIdentity(over.who ?? asUser).mutation(api.jobTypePaperwork.setNative, {
    orgId: over.orgId ?? ORG, projectType, categories, actor: ACTOR, auditId: over.auditId ?? "a1", now: NOW,
  } as never);
const undo = (t: T, projectType = "THEATRE", auditId = "a1", who: Who = asUser, actor = ACTOR) =>
  t.withIdentity(who).mutation(api.jobTypePaperwork.undoSetNative, { orgId: ORG, projectType, auditId, now: NOW + 1, actor } as never);

describe("setNative / list", () => {
  afterEach(() => vi.useRealTimers());

  test("sets a type's categories in canonical order, once per (org, type), and list reads them back", async () => {
    const t = makeT();
    await seed(t);
    expect(await set(t, "THEATRE", ["CONTRACT", "RISK_ASSESSMENT", "CONTRACT"])).toEqual({ projectType: "THEATRE", changed: true });
    expect((await rows(t))[0]).toMatchObject({ organizationId: ORG, projectType: "THEATRE", categories: ["RISK_ASSESSMENT", "CONTRACT"] });
    await set(t, "THEATRE", ["PHOTO"], { auditId: "a2" });
    expect(await rows(t)).toHaveLength(1);
    expect(await t.withIdentity(asUser).query(api.jobTypePaperwork.list, { orgId: ORG })).toEqual([{ projectType: "THEATRE", categories: ["PHOTO"] }]);
  });

  test("a save that changes nothing writes nothing", async () => {
    const t = makeT();
    await seed(t);
    await set(t, "TOUR", ["CAD"]);
    expect(await set(t, "TOUR", ["CAD"], { auditId: "a2" })).toEqual({ projectType: "TOUR", changed: false });
    expect(await set(t, "FESTIVAL", [], { auditId: "a3" })).toEqual({ projectType: "FESTIVAL", changed: false });
    expect(await rows(t)).toHaveLength(1);
  });

  test("only categories a person can give an uploaded file may be required", async () => {
    const t = makeT();
    await seed(t);
    for (const bad of ["OTHER", "QUOTE", "INVOICE"]) await expect(set(t, "TOUR", [bad])).rejects.toMatchObject({ data: { code: "INVALID_FIELD" } });
    expect(await rows(t)).toHaveLength(0);
  });

  test("below orgSettings:update nothing is written, and a foreign org's caller is refused", async () => {
    const t = makeT();
    await seed(t, "viewer");
    await expect(set(t, "TOUR", ["CAD"])).rejects.toThrow();
    await expect(set(t, "TOUR", ["CAD"], { who: { subject: "user_x", orgId: "org_2" } })).rejects.toThrow(/organization/i);
    expect(await rows(t)).toHaveLength(0);
    expect(await t.withIdentity(asUser).query(api.jobTypePaperwork.list, { orgId: ORG })).toEqual([]);
  });

  test("list never leaks another org's rows", async () => {
    const t = makeT();
    await seed(t);
    await t.run(async (ctx) => { await ctx.db.insert("jobTypePaperwork", { organizationId: "org_2", projectType: "TOUR", categories: ["CAD"] }); });
    expect(await t.withIdentity(asUser).query(api.jobTypePaperwork.list, { orgId: ORG })).toEqual([]);
    await expect(t.withIdentity(asUser).query(api.jobTypePaperwork.list, { orgId: "org_2" })).rejects.toThrow(/organization/i);
  });
});

describe("the exact Undo", () => {
  afterEach(() => vi.useRealTimers());

  test("restores the previous list exactly, and clears a list the write created", async () => {
    const t = makeT();
    await seed(t);
    await set(t, "THEATRE", ["CAD"]);
    await set(t, "THEATRE", ["CAD", "CONTRACT"], { auditId: "a2" });
    await undo(t, "THEATRE", "a2");
    expect((await rows(t))[0].categories).toEqual(["CAD"]);
    await undo(t, "THEATRE", "a1");
    expect((await rows(t))[0].categories).toEqual([]);
  });

  test("refuses once the list changed since, for a different author, twice, past the window, or with another type's audit id", async () => {
    const t = makeT();
    await seed(t);
    await set(t, "THEATRE", ["CAD"]);
    await set(t, "THEATRE", ["PHOTO"], { auditId: "a2" });
    await expect(undo(t, "THEATRE", "a1")).rejects.toMatchObject({ data: { code: "CHANGED_SINCE" } });
    await expect(undo(t, "THEATRE", "a2", { subject: "user_2", orgId: ORG }, { userId: "user_2", userName: "Bob" })).rejects.toMatchObject({ data: { code: "NOT_AUTHOR" } });
    await expect(undo(t, "TOUR", "a2")).rejects.toMatchObject({ data: { code: "NOT_FOUND" } });
    await undo(t, "THEATRE", "a2");
    await expect(undo(t, "THEATRE", "a2")).rejects.toMatchObject({ data: { code: "ALREADY_UNDONE" } });

    const w = makeT();
    await seed(w);
    await set(w, "THEATRE", ["CAD"]);
    vi.useFakeTimers();
    vi.setSystemTime(Date.now() + 11 * 60 * 1000);
    await expect(undo(w)).rejects.toThrow(/10 minutes|too long|expired/i);
  });

  test("another org cannot undo with this org's audit id, and a tampered audit row can't restore a category the write would refuse", async () => {
    const t = makeT();
    await seed(t);
    await set(t, "THEATRE", ["CAD"]);
    await set(t, "THEATRE", ["PHOTO"], { auditId: "a2" });
    await expect(
      t.withIdentity({ subject: "user_x", orgId: "org_2" }).mutation(api.jobTypePaperwork.undoSetNative, { orgId: "org_2", projectType: "THEATRE", auditId: "a2", now: NOW + 1, actor: { userId: "user_x", userName: "X" } } as never),
    ).rejects.toThrow();
    await t.run(async (ctx) => {
      const row = await ctx.db.query("activityLogs").withIndex("by_cuid", (q) => q.eq("id", "a2")).first();
      const d = JSON.parse(JSON.stringify(row!.details));
      d.fieldEdit.before.categories = ["OTHER"];
      await ctx.db.patch(row!._id, { details: d });
    });
    await expect(undo(t, "THEATRE", "a2")).rejects.toMatchObject({ data: { code: "INVALID_FIELD" } });
    expect((await rows(t))[0].categories).toEqual(["PHOTO"]);
  });
});

describe("projectReadiness.forProject paperwork", () => {
  async function seedJob(t: T, type: string | undefined) {
    await t.run(async (ctx) => {
      await ctx.db.insert("projects", { id: "p1", organizationId: ORG, projectNumber: "P-1", name: "Job", status: "ENQUIRY", isTemplate: false, ...(type ? { type } : {}), revision: 1, liveVersionId: "v1", createdAt: NOW, updatedAt: NOW } as never);
      await ctx.db.insert("projectVersions", { id: "v1", organizationId: ORG, projectId: "p1", number: 1, contentState: "ready", createdAt: NOW, createdById: "u1" });
      await ctx.db.insert("projects", { id: "p2", organizationId: "org_2", projectNumber: "P-2", name: "Theirs", status: "ENQUIRY", isTemplate: false, type: "THEATRE", revision: 1, liveVersionId: "v2", createdAt: NOW, updatedAt: NOW } as never);
      await ctx.db.insert("projectVersions", { id: "v2", organizationId: "org_2", projectId: "p2", number: 1, contentState: "ready", createdAt: NOW, createdById: "u1" });
    });
  }
  const addFile = (t: T, id: string, mediaType: string, opts: { org?: string; project?: string; withFile?: boolean } = {}) =>
    t.run(async (ctx) => {
      const org = opts.org ?? ORG;
      if (opts.withFile !== false) await ctx.db.insert("fileUploads", { id: `f_${id}`, organizationId: org, fileName: `${id}.pdf`, fileSize: 1, mimeType: "application/pdf", storageKey: id, url: "/x", uploadedById: USER } as never);
      await ctx.db.insert("projectMedia", { id, organizationId: org, projectId: opts.project ?? "p1", fileId: `f_${id}`, type: mediaType } as never);
    });
  const read = (t: T, projectId = "p1", orgId = ORG) =>
    t.withIdentity(asUser).query(api.projectReadiness.forProject, { orgId, projectId });

  test("no list for the type = nothing required; with a list it names what is required and what is on file", async () => {
    const t = makeT();
    await seed(t);
    await seedJob(t, "THEATRE");
    expect((await read(t)).paperwork).toEqual({ required: [], onFile: [], truncated: false });
    await set(t, "THEATRE", ["RISK_ASSESSMENT", "CONTRACT"]);
    await addFile(t, "m1", "RISK_ASSESSMENT");
    expect((await read(t)).paperwork).toEqual({ required: ["RISK_ASSESSMENT", "CONTRACT"], onFile: ["RISK_ASSESSMENT"], truncated: false });
    await addFile(t, "m2", "CONTRACT");
    expect((await read(t)).paperwork.onFile).toEqual(["RISK_ASSESSMENT", "CONTRACT"]);
  });

  test("a file another org holds, one on another job, or one whose stored file is gone never counts", async () => {
    const t = makeT();
    await seed(t);
    await seedJob(t, "THEATRE");
    await set(t, "THEATRE", ["CAD"]);
    await addFile(t, "m1", "CAD", { project: "p2", org: "org_2" });
    await addFile(t, "m2", "CAD", { withFile: false });
    expect((await read(t)).paperwork).toMatchObject({ required: ["CAD"], onFile: [] });
  });

  test("a job with no type has no requirement, and the read refuses another org's job", async () => {
    const t = makeT();
    await seed(t);
    await seedJob(t, undefined);
    await set(t, "THEATRE", ["CAD"]);
    expect((await read(t)).paperwork.required).toEqual([]);
    await expect(read(t, "p2")).rejects.toMatchObject({ data: { code: "NOT_FOUND" } });
  });
});
