/**
 * How a TEXT LINE (`isTextLine`, convex/lib/textLine.ts) reads once mapped into the Prisma line-item row shape.
 *
 * It stores only its words and its placement, so the defaults that fill a gear row's absent fields (`quantity 1`,
 * `status QUOTED`, `PER_DAY` × 1) would dress it up as a one-off quoted item. Both mappers (`project-line-item-read.ts`
 * for documents and `project-equipment-reconstruct.ts` for the Equipment tab) spread these over the mapped row
 * instead: quantity 0, no price, no discount, an inert FLAT × 1 pricing shape and an EMPTY status, which matches no
 * status filter, so it is never counted, priced or packed (`type: "TEXT"` is kept). ONE copy (R-3.1).
 */
export const TEXT_LINE_MAPPED_FIELDS = {
  quantity: 0,
  unitPrice: null,
  pricingType: "FLAT",
  duration: 1,
  discount: null,
  discountMode: null,
  lineTotal: null,
  priceBreakdown: null,
  status: "",
} as const;
