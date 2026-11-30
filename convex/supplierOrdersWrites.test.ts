// @vitest-environment node
//
// convex/supplierOrdersWrites.ts createNative + convex/supplierOrders.ts listBySupplier.
// Verifies: supplier/project org re-check, createdById from the verified actor, audit,
// RBAC (supplier:create), cross-tenant, and the supplier-scoped list (newest-first, item
// count, org-checked project join).
import { convexTest, type TestConvex } from "convex-test";
import { register as registerRateLimiter } from "@convex-dev/rate-limiter/test";
import { describe, test, expect } from "vitest";
import schema from "./schema";
import { api } from "./_generated/api";

const modules = import.meta.glob("./**/*.ts");
type T = TestConvex<typeof schema>;

const ORG = "org_1";
const OTHER = "org_2";
const USER = "user_1";
const NOW = 1_700_000_000_000;
const actor = { userId: USER, userName: "Alice" };
const asUser = { subject: USER, orgId: ORG, role: "manager" };

function makeT(): T {
  const t = convexTest(schema, modules);
  registerRateLimiter(t, "rateLimiter");
  return t;
}

async function seed(t: T, opts: { supplierOrg?: string } = {}) {
  await t.run(async (ctx) => {
    await ctx.db.insert("members", { id: "m1", organizationId: ORG, userId: USER, role: "manager" });
    await ctx.db.insert("suppliers", { id: "s1", organizationId: opts.supplierOrg ?? ORG, name: "Acme" });
    await ctx.db.insert("projects", { id: "P1", organizationId: ORG, projectNumber: "P1", name: "Gig", status: "CONFIRMED", isTemplate: false, createdAt: NOW, updatedAt: NOW });
  });
}

const create = (t: T, over: Record<string, unknown> = {}) =>
  t.withIdentity(asUser).mutation(api.supplierOrdersWrites.createNative, {
    id: "o1", orgId: ORG, supplierId: "s1", orderNumber: "PO-1", type: "PURCHASE", now: NOW, actor, auditId: "a1", ...over,
  });

describe("supplierOrdersWrites.createNative", () => {
  test("creates the order (createdById = verified actor) + audits", async () => {
    const t = makeT(); await seed(t);
    const res = await create(t, { projectId: "P1", status: "ORDERED" });
    expect(res).toEqual({ id: "o1" });
    const o = await t.run(async (ctx) => ctx.db.query("supplierOrders").withIndex("by_cuid", (q) => q.eq("id", "o1")).first());
    expect(o?.createdById).toBe(USER);
    expect(o?.status).toBe("ORDERED");
    const audit = await t.run(async (ctx) => ctx.db.query("activityLogs").withIndex("by_cuid", (q) => q.eq("id", "a1")).first());
    expect(audit?.summary).toBe("Created order PO-1");
  });

  test("rejects a duplicate (foreign) order id to prevent a cross-tenant count leak", async () => {
    const t = makeT(); await seed(t);
    // A victim order in ANOTHER org already holds id "o1".
    await t.run(async (ctx) => {
      await ctx.db.insert("supplierOrders", { id: "o1", organizationId: OTHER, supplierId: "sV", orderNumber: "VIC", type: "PURCHASE", createdAt: NOW });
    });
    await expect(create(t)).rejects.toThrow(/already exists/i);
  });

  test("rejects a supplier in another org", async () => {
    const t = makeT(); await seed(t, { supplierOrg: OTHER });
    await expect(create(t)).rejects.toThrow(/Supplier not found/i);
  });

  test("rejects a project in another org", async () => {
    const t = makeT(); await seed(t);
    await t.run(async (ctx) => {
      await ctx.db.insert("projects", { id: "Pother", organizationId: OTHER, projectNumber: "PX", name: "X", status: "CONFIRMED", isTemplate: false, createdAt: NOW, updatedAt: NOW });
    });
    await expect(create(t, { projectId: "Pother" })).rejects.toThrow(/Project not found/i);
  });

  // R-8.6.2 — a direct-mutation caller (bypassing supplierOrderSchema.parse() in the
  // browser hook) must still hit the same business-constraint bounds server-side.
  test("rejects an orderNumber over the 100-char bound", async () => {
    const t = makeT(); await seed(t);
    await expect(create(t, { orderNumber: "X".repeat(101) })).rejects.toThrow(/orderNumber/);
  });

  test("rejects an empty orderNumber", async () => {
    const t = makeT(); await seed(t);
    await expect(create(t, { orderNumber: "" })).rejects.toThrow(/orderNumber/);
  });

  test("rejects notes over the 2000-char bound", async () => {
    const t = makeT(); await seed(t);
    await expect(create(t, { notes: "X".repeat(2001) })).rejects.toThrow(/notes/);
  });

  test("RBAC: a viewer (no supplier:create) is rejected", async () => {
    const t = makeT(); await seed(t);
    await t.run(async (ctx) => {
      const m = await ctx.db.query("members").withIndex("by_cuid", (q) => q.eq("id", "m1")).first();
      if (m) await ctx.db.patch(m._id, { role: "viewer" });
    });
    await expect(
      t.withIdentity({ subject: USER, orgId: ORG, role: "viewer" }).mutation(api.supplierOrdersWrites.createNative, {
        id: "o1", orgId: ORG, supplierId: "s1", orderNumber: "PO-1", type: "PURCHASE", now: NOW, actor, auditId: "a1",
      }),
    ).rejects.toThrow(/Forbidden|permission/i);
  });

  // WS7 #946 latent-bug fix — orderNumber uniqueness was documented but never checked.
  test("rejects a duplicate orderNumber within the same org", async () => {
    const t = makeT(); await seed(t);
    await create(t, { id: "o1", orderNumber: "PO-DUP" });
    await expect(create(t, { id: "o2", orderNumber: "PO-DUP" })).rejects.toThrow(/already exists/i);
  });

  test("allows the SAME orderNumber in a DIFFERENT org", async () => {
    const t = makeT(); await seed(t);
    await create(t, { id: "o1", orderNumber: "PO-SAME" });
    await t.run(async (ctx) => {
      await ctx.db.insert("members", { id: "m2", organizationId: OTHER, userId: "user_2", role: "manager" });
      await ctx.db.insert("suppliers", { id: "s2", organizationId: OTHER, name: "Other Acme" });
    });
    const res = await t.withIdentity({ subject: "user_2", orgId: OTHER, role: "manager" }).mutation(api.supplierOrdersWrites.createNative, {
      id: "o2", orgId: OTHER, supplierId: "s2", orderNumber: "PO-SAME", type: "PURCHASE", now: NOW, actor: { userId: "user_2", userName: "Bob" }, auditId: "a2",
    });
    expect(res).toEqual({ id: "o2" });
  });
});

describe("supplierOrdersWrites.updateNative", () => {
  async function seedOrder(t: T, status: "DRAFT" | "ORDERED" | "PARTIAL" | "RECEIVED" | "CANCELLED" = "DRAFT") {
    await seed(t);
    await t.run(async (ctx) => {
      await ctx.db.insert("supplierOrders", { id: "o1", organizationId: ORG, supplierId: "s1", orderNumber: "PO-1", type: "PURCHASE", status, createdAt: NOW });
    });
  }

  test("header edit: status/orderDate/expectedDate/notes; audits", async () => {
    const t = makeT(); await seedOrder(t, "DRAFT");
    await t.withIdentity(asUser).mutation(api.supplierOrdersWrites.updateNative, {
      id: "o1", orgId: ORG, status: "ORDERED", orderDate: NOW, expectedDate: NOW + 86_400_000, notes: "call ahead", now: NOW + 1, actor, auditId: "au1",
    });
    const o = await t.run(async (ctx) => ctx.db.query("supplierOrders").withIndex("by_cuid", (q) => q.eq("id", "o1")).first());
    expect(o?.status).toBe("ORDERED");
    expect(o?.orderDate).toBe(NOW);
    expect(o?.expectedDate).toBe(NOW + 86_400_000);
    expect(o?.notes).toBe("call ahead");
    const log = await t.run(async (ctx) => ctx.db.query("activityLogs").withIndex("by_cuid", (q) => q.eq("id", "au1")).first());
    expect(log?.summary).toBe("Changed order PO-1 status to ORDERED");
  });

  test("valid status machine: DRAFT -> ORDERED -> PARTIAL -> RECEIVED (auto-sets receivedDate)", async () => {
    const t = makeT(); await seedOrder(t, "DRAFT");
    await t.withIdentity(asUser).mutation(api.supplierOrdersWrites.updateNative, { id: "o1", orgId: ORG, status: "ORDERED", now: NOW, actor, auditId: "a1" });
    await t.withIdentity(asUser).mutation(api.supplierOrdersWrites.updateNative, { id: "o1", orgId: ORG, status: "PARTIAL", now: NOW, actor, auditId: "a2" });
    await t.withIdentity(asUser).mutation(api.supplierOrdersWrites.updateNative, { id: "o1", orgId: ORG, status: "RECEIVED", now: NOW + 5, actor, auditId: "a3" });
    const o = await t.run(async (ctx) => ctx.db.query("supplierOrders").withIndex("by_cuid", (q) => q.eq("id", "o1")).first());
    expect(o?.status).toBe("RECEIVED");
    expect(o?.receivedDate).toBe(NOW + 5);
  });

  test("re-saving while already RECEIVED does not re-stamp receivedDate", async () => {
    const t = makeT(); await seedOrder(t, "RECEIVED");
    await t.run(async (ctx) => {
      const o = await ctx.db.query("supplierOrders").withIndex("by_cuid", (q) => q.eq("id", "o1")).first();
      if (o) await ctx.db.patch(o._id, { receivedDate: NOW - 1000 });
    });
    await t.withIdentity(asUser).mutation(api.supplierOrdersWrites.updateNative, { id: "o1", orgId: ORG, status: "RECEIVED", notes: "still received", now: NOW + 999, actor, auditId: "a1" });
    const o = await t.run(async (ctx) => ctx.db.query("supplierOrders").withIndex("by_cuid", (q) => q.eq("id", "o1")).first());
    expect(o?.receivedDate).toBe(NOW - 1000); // untouched
  });

  test("rejects an invalid transition (DRAFT -> RECEIVED, skipping ORDERED/PARTIAL)", async () => {
    const t = makeT(); await seedOrder(t, "DRAFT");
    await expect(
      t.withIdentity(asUser).mutation(api.supplierOrdersWrites.updateNative, { id: "o1", orgId: ORG, status: "RECEIVED", now: NOW, actor, auditId: "a1" }),
    ).rejects.toThrow(/Cannot transition/i);
  });

  test("rejects a transition out of a terminal state (CANCELLED -> ORDERED)", async () => {
    const t = makeT(); await seedOrder(t, "CANCELLED");
    await expect(
      t.withIdentity(asUser).mutation(api.supplierOrdersWrites.updateNative, { id: "o1", orgId: ORG, status: "ORDERED", now: NOW, actor, auditId: "a1" }),
    ).rejects.toThrow(/Cannot transition/i);
  });

  test("CANCELLED reachable from DRAFT/ORDERED/PARTIAL", async () => {
    const t = makeT(); await seedOrder(t, "PARTIAL");
    await t.withIdentity(asUser).mutation(api.supplierOrdersWrites.updateNative, { id: "o1", orgId: ORG, status: "CANCELLED", now: NOW, actor, auditId: "a1" });
    const o = await t.run(async (ctx) => ctx.db.query("supplierOrders").withIndex("by_cuid", (q) => q.eq("id", "o1")).first());
    expect(o?.status).toBe("CANCELLED");
  });

  test("cross-tenant order rejected", async () => {
    const t = makeT(); await seed(t);
    await t.run(async (ctx) => {
      await ctx.db.insert("supplierOrders", { id: "o1", organizationId: OTHER, supplierId: "sV", orderNumber: "VIC", type: "PURCHASE", createdAt: NOW });
    });
    await expect(
      t.withIdentity(asUser).mutation(api.supplierOrdersWrites.updateNative, { id: "o1", orgId: ORG, status: "ORDERED", now: NOW, actor, auditId: "a1" }),
    ).rejects.toThrow(/Order not found/i);
  });

  test("RBAC: a viewer (no supplier:update) is rejected", async () => {
    const t = makeT(); await seedOrder(t, "DRAFT");
    await t.run(async (ctx) => {
      const m = await ctx.db.query("members").withIndex("by_cuid", (q) => q.eq("id", "m1")).first();
      if (m) await ctx.db.patch(m._id, { role: "viewer" });
    });
    await expect(
      t.withIdentity({ subject: USER, orgId: ORG, role: "viewer" }).mutation(api.supplierOrdersWrites.updateNative, { id: "o1", orgId: ORG, status: "ORDERED", now: NOW, actor, auditId: "a1" }),
    ).rejects.toThrow(/Forbidden|permission/i);
  });
});

describe("supplierOrdersWrites.deleteNative", () => {
  // supplier:delete is admin/owner-only (manager has create/read/update but NOT
  // delete — convex/lib/permissionsCore.ts). Promote the seeded "m1" member row
  // (whose role the permission check actually reads, not the identity object) so
  // the success-path tests exercise real authorization, not just the org guard.
  async function seedOrder(t: T) {
    await seed(t);
    await t.run(async (ctx) => {
      await ctx.db.insert("supplierOrders", { id: "o1", organizationId: ORG, supplierId: "s1", orderNumber: "PO-1", type: "PURCHASE", createdAt: NOW });
      const m = await ctx.db.query("members").withIndex("by_cuid", (q) => q.eq("id", "m1")).first();
      if (m) await ctx.db.patch(m._id, { role: "admin" });
    });
  }
  const asAdmin = { subject: USER, orgId: ORG, role: "admin" };

  test("deletes the order + its items; audits", async () => {
    const t = makeT(); await seedOrder(t);
    await t.run(async (ctx) => {
      await ctx.db.insert("supplierOrderItems", { id: "i1", orderId: "o1", description: "Widget", sortOrder: 0 });
    });
    await t.withIdentity(asAdmin).mutation(api.supplierOrdersWrites.deleteNative, { id: "o1", orgId: ORG, now: NOW, actor, auditId: "ad1" });
    expect(await t.run(async (ctx) => ctx.db.query("supplierOrders").withIndex("by_cuid", (q) => q.eq("id", "o1")).first())).toBeNull();
    expect(await t.run(async (ctx) => ctx.db.query("supplierOrderItems").withIndex("by_orderId", (q) => q.eq("orderId", "o1")).collect())).toEqual([]);
    const log = await t.run(async (ctx) => ctx.db.query("activityLogs").withIndex("by_cuid", (q) => q.eq("id", "ad1")).first());
    expect(log?.summary).toBe("Deleted order PO-1");
  });

  test("blocks deletion when an asset is linked to the order", async () => {
    const t = makeT(); await seedOrder(t);
    await t.run(async (ctx) => {
      await ctx.db.insert("models", { id: "mo1", organizationId: ORG, name: "Console" });
      await ctx.db.insert("assets", { id: "as1", organizationId: ORG, modelId: "mo1", assetTag: "T1", supplierOrderId: "o1" });
    });
    await expect(
      t.withIdentity(asAdmin).mutation(api.supplierOrdersWrites.deleteNative, { id: "o1", orgId: ORG, now: NOW, actor, auditId: "ad1" }),
    ).rejects.toThrow(/assets linked/i);
  });

  test("blocks deletion when a sub-hire is linked to the order (WS7 #946 FK)", async () => {
    const t = makeT(); await seedOrder(t);
    await t.run(async (ctx) => {
      await ctx.db.insert("subHires", { id: "sh1", organizationId: ORG, supplierId: "s1", createdById: USER, orderNumber: "SH-1", status: "DRAFT", showOnDocs: false, supplierOrderId: "o1" });
    });
    await expect(
      t.withIdentity(asAdmin).mutation(api.supplierOrdersWrites.deleteNative, { id: "o1", orgId: ORG, now: NOW, actor, auditId: "ad1" }),
    ).rejects.toThrow(/linked to a sub-hire/i);
  });

  test("cross-tenant order rejected", async () => {
    const t = makeT(); await seed(t);
    await t.run(async (ctx) => {
      const m = await ctx.db.query("members").withIndex("by_cuid", (q) => q.eq("id", "m1")).first();
      if (m) await ctx.db.patch(m._id, { role: "admin" });
      await ctx.db.insert("supplierOrders", { id: "o1", organizationId: OTHER, supplierId: "sV", orderNumber: "VIC", type: "PURCHASE", createdAt: NOW });
    });
    await expect(
      t.withIdentity(asAdmin).mutation(api.supplierOrdersWrites.deleteNative, { id: "o1", orgId: ORG, now: NOW, actor, auditId: "ad1" }),
    ).rejects.toThrow(/Order not found/i);
  });

  test("RBAC: a manager (create/read/update only, no delete) is rejected", async () => {
    const t = makeT(); await seed(t); // seed() alone leaves m1 as "manager" (no admin promotion)
    await t.run(async (ctx) => {
      await ctx.db.insert("supplierOrders", { id: "o1", organizationId: ORG, supplierId: "s1", orderNumber: "PO-1", type: "PURCHASE", createdAt: NOW });
    });
    await expect(
      t.withIdentity(asUser).mutation(api.supplierOrdersWrites.deleteNative, { id: "o1", orgId: ORG, now: NOW, actor, auditId: "ad1" }),
    ).rejects.toThrow(/Forbidden|permission/i);
  });
});

describe("supplierOrders.listBySupplier", () => {
  test("returns the supplier's orders newest-first with item count + org-checked project", async () => {
    const t = makeT(); await seed(t);
    await t.run(async (ctx) => {
      await ctx.db.insert("supplierOrders", { id: "o1", organizationId: ORG, supplierId: "s1", orderNumber: "PO-1", type: "PURCHASE", status: "DRAFT", projectId: "P1", createdAt: NOW });
      await ctx.db.insert("supplierOrders", { id: "o2", organizationId: ORG, supplierId: "s1", orderNumber: "PO-2", type: "PURCHASE", createdAt: NOW + 10 });
      await ctx.db.insert("supplierOrders", { id: "oX", organizationId: ORG, supplierId: "sOther", orderNumber: "PO-X", type: "PURCHASE", createdAt: NOW });
      await ctx.db.insert("supplierOrderItems", { id: "i1", orderId: "o1", description: "widget", quantity: 1, sortOrder: 0 });
      await ctx.db.insert("supplierOrderItems", { id: "i2", orderId: "o1", description: "gadget", quantity: 1, sortOrder: 1 });
    });
    const res = await t.withIdentity(asUser).query(api.supplierOrders.listBySupplier, { orgId: ORG, supplierId: "s1" });
    expect(res.orders.map((o) => o.id)).toEqual(["o2", "o1"]); // newest first, other-supplier excluded
    const o1 = res.orders.find((o) => o.id === "o1");
    expect(o1?._count.items).toBe(2);
    expect(o1?.project).toEqual({ id: "P1", name: "Gig", projectNumber: "P1" });
    expect(res.orders.find((o) => o.id === "o2")?.status).toBe("DRAFT"); // default when absent
  });

  test("cross-tenant: another org's caller sees no orders (org guard)", async () => {
    const t = makeT(); await seed(t);
    await t.run(async (ctx) => {
      await ctx.db.insert("supplierOrders", { id: "o1", organizationId: ORG, supplierId: "s1", orderNumber: "PO-1", type: "PURCHASE", createdAt: NOW });
    });
    await expect(
      t.withIdentity({ subject: "intruder", orgId: OTHER }).query(api.supplierOrders.listBySupplier, { orgId: ORG, supplierId: "s1" }),
    ).rejects.toThrow(/Forbidden|organization/i);
  });
});

describe("supplierOrders.getDetail", () => {
  test("returns header + supplier + project + items (with model/asset) + linked assets + invoice", async () => {
    const t = makeT(); await seed(t);
    await t.run(async (ctx) => {
      await ctx.db.insert("supplierOrders", { id: "o1", organizationId: ORG, supplierId: "s1", orderNumber: "PO-1", type: "PURCHASE", status: "ORDERED", projectId: "P1", total: 100, createdAt: NOW, invoiceFileId: "f1" });
      await ctx.db.insert("models", { id: "mo1", organizationId: ORG, name: "Console" });
      await ctx.db.insert("assets", { id: "as1", organizationId: ORG, modelId: "mo1", assetTag: "TAG-1", status: "AVAILABLE", supplierOrderId: "o1" });
      await ctx.db.insert("supplierOrderItems", { id: "i1", orderId: "o1", description: "Console x1", quantity: 1, modelId: "mo1", assetId: "as1", sortOrder: 0 });
      await ctx.db.insert("fileUploads", { id: "f1", organizationId: ORG, fileName: "invoice.pdf", fileSize: 100, mimeType: "application/pdf", storageKey: "sk1", url: "/api/files/sk1", uploadedById: USER });
    });
    const res = await t.withIdentity(asUser).query(api.supplierOrders.getDetail, { orgId: ORG, id: "o1" });
    if (!res) throw new Error("expected order");
    expect(res.orderNumber).toBe("PO-1");
    expect(res.supplier).toEqual({ id: "s1", name: "Acme" });
    expect(res.project).toEqual({ id: "P1", name: "Gig", projectNumber: "P1", rentalEndDate: null });
    expect(res.items).toHaveLength(1);
    expect(res.items[0]).toMatchObject({ description: "Console x1", model: { id: "mo1", name: "Console" }, asset: { id: "as1", assetTag: "TAG-1" } });
    expect(res.assets).toEqual([{ id: "as1", assetTag: "TAG-1", status: "AVAILABLE", model: { id: "mo1", name: "Console" } }]);
    expect(res.invoice).toEqual({ id: "f1", fileName: "invoice.pdf", fileSize: 100, mimeType: "application/pdf", url: "/api/files/sk1" });
  });

  test("cross-tenant: another org's caller gets null (not a thrown error — reactively consumed)", async () => {
    const t = makeT(); await seed(t);
    await t.run(async (ctx) => {
      await ctx.db.insert("supplierOrders", { id: "o1", organizationId: ORG, supplierId: "s1", orderNumber: "PO-1", type: "PURCHASE", createdAt: NOW });
    });
    const res = await t.withIdentity({ subject: "intruder", orgId: OTHER }).query(api.supplierOrders.getDetail, { orgId: OTHER, id: "o1" });
    expect(res).toBeNull();
  });

  test("returns null for a missing order", async () => {
    const t = makeT(); await seed(t);
    const res = await t.withIdentity(asUser).query(api.supplierOrders.getDetail, { orgId: ORG, id: "nope" });
    expect(res).toBeNull();
  });
});

describe("supplierOrdersWrites.attachInvoiceNative / removeInvoiceNative", () => {
  async function seedOrderAndFiles(t: T) {
    await seed(t);
    await t.run(async (ctx) => {
      await ctx.db.insert("supplierOrders", { id: "o1", organizationId: ORG, supplierId: "s1", orderNumber: "PO-1", type: "PURCHASE", createdAt: NOW });
      await ctx.db.insert("fileUploads", { id: "f1", organizationId: ORG, fileName: "invoice1.pdf", fileSize: 10, mimeType: "application/pdf", storageKey: "sk1", url: "/api/files/sk1", uploadedById: USER });
      await ctx.db.insert("storedFiles", { storageId: "sk1", organizationId: ORG, folder: "supplier-order-invoices" });
      await ctx.db.insert("fileUploads", { id: "f2", organizationId: ORG, fileName: "invoice2.pdf", fileSize: 20, mimeType: "application/pdf", storageKey: "sk2", url: "/api/files/sk2", uploadedById: USER });
      await ctx.db.insert("storedFiles", { storageId: "sk2", organizationId: ORG, folder: "supplier-order-invoices" });
    });
  }

  test("attach links the file + audits", async () => {
    const t = makeT(); await seedOrderAndFiles(t);
    await t.withIdentity(asUser).mutation(api.supplierOrdersWrites.attachInvoiceNative, { id: "o1", orgId: ORG, fileId: "f1", now: NOW, actor, auditId: "a1" });
    const order = await t.run(async (ctx) => ctx.db.query("supplierOrders").withIndex("by_cuid", (q) => q.eq("id", "o1")).first());
    expect(order?.invoiceFileId).toBe("f1");
    const log = await t.run(async (ctx) => ctx.db.query("activityLogs").withIndex("by_cuid", (q) => q.eq("id", "a1")).first());
    expect(log?.summary).toBe("Attached invoice to order PO-1");
  });

  test("re-attaching a different file deletes the superseded file's bytes + row", async () => {
    const t = makeT(); await seedOrderAndFiles(t);
    await t.withIdentity(asUser).mutation(api.supplierOrdersWrites.attachInvoiceNative, { id: "o1", orgId: ORG, fileId: "f1", now: NOW, actor, auditId: "a1" });
    await t.withIdentity(asUser).mutation(api.supplierOrdersWrites.attachInvoiceNative, { id: "o1", orgId: ORG, fileId: "f2", now: NOW, actor, auditId: "a2" });
    const order = await t.run(async (ctx) => ctx.db.query("supplierOrders").withIndex("by_cuid", (q) => q.eq("id", "o1")).first());
    expect(order?.invoiceFileId).toBe("f2");
    const oldFile = await t.run(async (ctx) => ctx.db.query("fileUploads").withIndex("by_cuid", (q) => q.eq("id", "f1")).first());
    expect(oldFile).toBeNull();
  });

  test("rejects a file belonging to another org", async () => {
    const t = makeT(); await seedOrderAndFiles(t);
    await t.run(async (ctx) => {
      await ctx.db.insert("fileUploads", { id: "fX", organizationId: OTHER, fileName: "x.pdf", fileSize: 1, mimeType: "application/pdf", storageKey: "skX", url: "/api/files/skX", uploadedById: USER });
    });
    await expect(
      t.withIdentity(asUser).mutation(api.supplierOrdersWrites.attachInvoiceNative, { id: "o1", orgId: ORG, fileId: "fX", now: NOW, actor, auditId: "a1" }),
    ).rejects.toThrow(/File not found/i);
  });

  test("rejects an order belonging to another org", async () => {
    const t = makeT(); await seedOrderAndFiles(t);
    await t.run(async (ctx) => {
      await ctx.db.insert("supplierOrders", { id: "oOther", organizationId: OTHER, supplierId: "sX", orderNumber: "PO-X", type: "PURCHASE", createdAt: NOW });
    });
    await expect(
      t.withIdentity(asUser).mutation(api.supplierOrdersWrites.attachInvoiceNative, { id: "oOther", orgId: ORG, fileId: "f1", now: NOW, actor, auditId: "a1" }),
    ).rejects.toThrow(/Order not found/i);
  });

  test("RBAC: a viewer (no supplier:update) is rejected", async () => {
    const t = makeT(); await seedOrderAndFiles(t);
    await t.run(async (ctx) => {
      const m = await ctx.db.query("members").withIndex("by_cuid", (q) => q.eq("id", "m1")).first();
      if (m) await ctx.db.patch(m._id, { role: "viewer" });
    });
    await expect(
      t.withIdentity({ subject: USER, orgId: ORG, role: "viewer" }).mutation(api.supplierOrdersWrites.attachInvoiceNative, { id: "o1", orgId: ORG, fileId: "f1", now: NOW, actor, auditId: "a1" }),
    ).rejects.toThrow(/Forbidden|permission/i);
  });

  test("remove deletes the file's bytes + row, clears invoiceFileId, and audits", async () => {
    const t = makeT(); await seedOrderAndFiles(t);
    await t.withIdentity(asUser).mutation(api.supplierOrdersWrites.attachInvoiceNative, { id: "o1", orgId: ORG, fileId: "f1", now: NOW, actor, auditId: "a1" });
    await t.withIdentity(asUser).mutation(api.supplierOrdersWrites.removeInvoiceNative, { id: "o1", orgId: ORG, now: NOW, actor, auditId: "a2" });
    const order = await t.run(async (ctx) => ctx.db.query("supplierOrders").withIndex("by_cuid", (q) => q.eq("id", "o1")).first());
    expect(order?.invoiceFileId).toBeUndefined();
    const file = await t.run(async (ctx) => ctx.db.query("fileUploads").withIndex("by_cuid", (q) => q.eq("id", "f1")).first());
    expect(file).toBeNull();
    const log = await t.run(async (ctx) => ctx.db.query("activityLogs").withIndex("by_cuid", (q) => q.eq("id", "a2")).first());
    expect(log?.summary).toBe("Removed invoice from order PO-1");
  });

  test("remove is idempotent when there's no invoice", async () => {
    const t = makeT(); await seedOrderAndFiles(t);
    const res = await t.withIdentity(asUser).mutation(api.supplierOrdersWrites.removeInvoiceNative, { id: "o1", orgId: ORG, now: NOW, actor, auditId: "a1" });
    expect(res).toEqual({ id: "o1" });
  });
});
