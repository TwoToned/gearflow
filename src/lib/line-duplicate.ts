/**
 * Which Equipment lines offer `Duplicate`: a model-backed gear line that is not a kit, a kit member or
 * accessory, a sub-hire line, a case, a sale (it draws on a stock pool) or one specific serial asset (a
 * copy would book it twice). Convex cannot import from `src/`, so `duplicateRefusal`
 * (`convex/lineItemDuplicateWrites.ts`) re-states it as the server's authority; `line-duplicate.test.ts`
 * pins that the two agree. The client predicate only decides whether the verb is shown.
 */
export function canDuplicateLine(line: {
  type?: string | null;
  modelId?: string | null;
  assetId?: string | null;
  kitId?: string | null;
  isKitChild?: boolean | null;
  isCustomItem?: boolean | null;
  isContainerLineItem?: boolean | null;
  subHireId?: string | null;
  subHireItemId?: string | null;
  subHireGroupId?: string | null;
  supplierOrderId?: string | null;
}): boolean {
  const blockers = [
    line.isKitChild, line.kitId, line.isContainerLineItem, line.isCustomItem, line.assetId,
    line.subHireId, line.subHireItemId, line.subHireGroupId, line.supplierOrderId,
    line.type != null && line.type !== "EQUIPMENT",
    !line.modelId,
  ];
  return !blockers.some(Boolean);
}
