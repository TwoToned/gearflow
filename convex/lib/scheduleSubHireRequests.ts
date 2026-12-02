import type { QueryCtx } from "../_generated/server";
import { ReadBudget } from "./readBudget";

/**
 * The Schedule's `Sub-hire requested` rows (spec §9o.4, the model-day sheet): the sub-hire items
 * that have been asked of a supplier for a model and have not arrived yet, with the supplier and
 * the window. A request is an order still `DRAFT` or `CONFIRMED` (on hire / returned / cancelled
 * orders are not "requested"). Pure data, no money: cost and charge never leave this read.
 * One `ReadBudget` bounds it; a cut is reported as `truncated`, never silently dropped.
 */
export const REQUESTED_ORDER_STATUSES: ReadonlySet<string> = new Set(["DRAFT", "CONFIRMED"]);

export interface SubHireRequest {
  modelId: string;
  orderId: string;
  orderNumber: string;
  status: "DRAFT" | "CONFIRMED";
  supplierName: string | null;
  quantity: number;
  startMs: number;
  endMs: number;
}

const ORDER_SCAN = 400;
const ITEMS_PER_ORDER = 60;
const READS = 2_500;

export async function loadSubHireRequests(
  ctx: QueryCtx,
  orgId: string,
  range: { startMs: number; endMs: number },
): Promise<{ rows: SubHireRequest[]; truncated: boolean }> {
  const budget = new ReadBudget(READS);
  const grant = budget.take(ORDER_SCAN);
  const orders = await ctx.db
    .query("subHires")
    .withIndex("by_organizationId", (q) => q.eq("organizationId", orgId))
    .order("desc")
    .take(grant + 1);
  if (orders.length > grant) budget.truncated = true;
  const live = orders.slice(0, grant).filter((o) => {
    if (!o.status || !REQUESTED_ORDER_STATUSES.has(o.status)) return false;
    if (o.hireStart == null || o.hireEnd == null) return false;
    return o.hireStart <= range.endMs && o.hireEnd >= range.startMs;
  });
  const suppliers = new Map<string, string | null>();
  const rows: SubHireRequest[] = [];
  for (const o of live) {
    const got = budget.take(ITEMS_PER_ORDER + 1);
    if (got === 0) break;
    const items = await ctx.db.query("subHireItems").withIndex("by_subHireId", (q) => q.eq("subHireId", o.id)).take(got);
    if (items.length >= ITEMS_PER_ORDER + 1) budget.truncated = true;
    if (!suppliers.has(o.supplierId)) {
      const s = await ctx.db.query("suppliers").withIndex("by_cuid", (q) => q.eq("id", o.supplierId)).first();
      suppliers.set(o.supplierId, s && s.organizationId === orgId ? s.name : null);
    }
    for (const it of items.slice(0, ITEMS_PER_ORDER)) {
      if (!it.modelId) continue;
      rows.push({
        modelId: it.modelId,
        orderId: o.id,
        orderNumber: o.orderNumber,
        status: o.status as "DRAFT" | "CONFIRMED",
        supplierName: suppliers.get(o.supplierId) ?? null,
        quantity: it.quantity ?? 1,
        startMs: o.hireStart!,
        endMs: o.hireEnd!,
      });
    }
  }
  return { rows, truncated: budget.truncated };
}
