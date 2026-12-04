/**
 * "Charge as extra" (BK-E4) through the FULL client-facing document pipeline: a Project Group member the
 * operator marked `chargeAsExtra` bills BESIDE the group's bundle, so a quote/invoice prints it as its own
 * PRICED row right under the group's row (never as a price-less disclosed child, never inside the bundle).
 *
 *   structureLineItems (collapse mode) -> QuoteDocument render -> pdf-parse text extraction
 */
import { describe, it, expect } from "vitest";
import { structureLineItems, type CategoryForStructuring } from "./structure-line-items";
import type { DocumentLineItem } from "./types";
import { QuoteDocument } from "@/lib/react-pdf/quote-document";
import { renderPdfPages } from "@/lib/react-pdf/pdf-test-utils";
import { makeSpikeData } from "@/lib/react-pdf/fixture";

const CATEGORY = "Lighting";
const GROUP_ID = "grp-1";
const GROUP_TITLE = "Lighting Package";

function member(over: Partial<DocumentLineItem> & { id: string }): DocumentLineItem {
  return {
    description: null, quantity: 1, checkedOutQuantity: 0, unitPrice: 100, pricingType: "FLAT", duration: 1, discount: null,
    lineTotal: 100, groupName: null, categoryName: CATEGORY, groupTitle: GROUP_TITLE, groupId: GROUP_ID, isGroupRow: false,
    isOptional: false, notes: null, status: "CONFIRMED", model: null, asset: null, bulkAsset: null, ...over,
  } as DocumentLineItem;
}

function scenario(over: { extra?: boolean; disclosedToo?: boolean } = {}) {
  const rawLineItems: DocumentLineItem[] = [
    member({ id: "m-par", quantity: 24, lineTotal: 1200, model: { name: "LED Par RGBW" } }),
    member({ id: "m-haze", quantity: 1, lineTotal: 777, unitPrice: 777, model: { name: "Hazer Rental" }, chargeAsExtra: over.extra ?? true, showInGroupOnDocs: over.disclosedToo || undefined }),
  ];
  const categories: CategoryForStructuring[] = [
    { id: "cat-lx", name: CATEGORY, sortOrder: 0, groups: [{ id: GROUP_ID, title: GROUP_TITLE, description: null, quantity: 1, price: 8000, discount: null, sortOrder: 0 }] },
  ];
  return { rawLineItems, categories };
}

describe("Charge as extra: structuring", () => {
  it("prints the extra as its own row after the group's row, priced, and leaves the bundle row alone", () => {
    const { rawLineItems, categories } = scenario();
    const out = structureLineItems(rawLineItems, categories, { expandProjectGroups: false });
    expect(out.map((r) => r.id)).toEqual([`group-${GROUP_ID}`, "m-haze"]);
    expect(out[0].lineTotal).toBe(8000);
    expect(out[0].childLineItems).toBeUndefined();
    expect(out[1].lineTotal).toBe(777);
    expect(out[1].priceHidden).toBeUndefined();
    expect(out[1].groupName).toBe(CATEGORY);
  });

  it("never lists the extra twice, even when it is also marked as shown", () => {
    const { rawLineItems, categories } = scenario({ disclosedToo: true });
    const out = structureLineItems(rawLineItems, categories, { expandProjectGroups: false });
    expect(out.map((r) => r.id)).toEqual([`group-${GROUP_ID}`, "m-haze"]);
    expect(out[0].childLineItems).toBeUndefined();
  });

  it("changes nothing without the flag", () => {
    const { rawLineItems, categories } = scenario({ extra: false });
    const out = structureLineItems(rawLineItems, categories, { expandProjectGroups: false });
    expect(out.map((r) => r.id)).toEqual([`group-${GROUP_ID}`]);
  });

  it("leaves a warehouse (expand) document as it was: every member under the group, no extra row", () => {
    const { rawLineItems, categories } = scenario();
    const out = structureLineItems(rawLineItems, categories, { expandProjectGroups: true });
    expect(out.map((r) => r.id)).toEqual([`group-${GROUP_ID}`]);
    expect(out[0].childLineItems?.map((c) => c.id)).toEqual(["m-par", "m-haze"]);
  });
});

describe("Charge as extra: rendered quote", () => {
  it("prints the bundle price and the extra's own price, and keeps the bundled gear's price off", async () => {
    const { rawLineItems, categories } = scenario();
    const structured = structureLineItems(rawLineItems, categories, { expandProjectGroups: false });
    const data = makeSpikeData({ line_items: structured, total_items: structured.length });
    const { fullText } = await renderPdfPages(<QuoteDocument data={data} />);
    expect(fullText).toContain(GROUP_TITLE);
    expect(fullText).toContain("8,000");
    expect(fullText).toContain("Hazer Rental");
    expect(fullText).toContain("777");
    // The gear that rides inside the bundle never prints.
    expect(fullText).not.toContain("LED Par RGBW");
    expect(fullText).not.toContain("1,200");
  });
});
