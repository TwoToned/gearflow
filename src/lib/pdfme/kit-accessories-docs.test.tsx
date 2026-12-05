/**
 * Kit extras (kit accessories) on documents, through the full pipeline the
 * CLAUDE.md "Test coverage rule" names: flat Convex docs -> reconstruction ->
 * model/bulk-asset attach -> structureLineItems -> filter -> render.
 *
 * A kit line has BOTH `KIT` children (its members) and `ACCESSORY` children
 * (its extras). Warehouse docs (showKitChildren: true) list the extras under
 * the kit; client docs (quote/invoice, showKitChildren: false) print the kit
 * row only. Extras are never priced and never part of an ITEMIZED kit's total.
 */
import { describe, it, expect } from "vitest";
import { mapLineItemDoc } from "@/lib/project-line-item-read";
import { indexChildren, indexUnits, reconstructScope } from "@/lib/project-line-item-tree-read";
import { attachLineItemTree, attachAssetBulkAssetTree, type LineItemAttachMaps } from "@/lib/line-item-tree-read";
import type { ConvexModel } from "@/lib/models-read";
import type { ConvexBulkAsset } from "@/lib/assets-read";
import { structureLineItems } from "./structure-line-items";
import type { DocumentLineItem } from "./types";
import { PackingListDocument } from "@/lib/react-pdf/packing-list-document";
import { ReturnSheetDocument } from "@/lib/react-pdf/return-sheet-document";
import { DeliveryDocketDocument } from "@/lib/react-pdf/delivery-docket-document";
import { QuoteDocument } from "@/lib/react-pdf/quote-document";
import { InvoiceDocument } from "@/lib/react-pdf/invoice-document";
import { renderPdfPages } from "@/lib/react-pdf/pdf-test-utils";
import { makeSpikeData } from "@/lib/react-pdf/fixture";

const MS = 1_700_000_000_000;

function model(id: string, name: string): ConvexModel {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return { _id: `cm-${id}`, _creationTime: 1, id, organizationId: "o", name, modelNumber: name, isActive: true } as any;
}
const maps: LineItemAttachMaps = {
  models: new Map([
    ["m-mic", model("m-mic", "Wireless Mic")],
    ["m-clamp", model("m-clamp", "Safety Clamp")],
  ]),
  suppliers: new Map(),
  categories: new Map(),
};
const bulkMap = new Map<string, ConvexBulkAsset>([
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  ["b-clamp", { _id: "cb1", _creationTime: 1, id: "b-clamp", organizationId: "o", assetTag: "CLAMP-BIN", modelId: "m-clamp" } as any],
]);

function row(over: Record<string, unknown>) {
  return { _creationTime: 1, organizationId: "o", projectId: "p", type: "EQUIPMENT", quantity: 1, sortOrder: 0, createdAt: MS, updatedAt: MS, ...over };
}

/** A kit line with one member plus two extras (stock + text), at `status`. */
function kitDocs(status: string, withExtras = true) {
  return [
    row({ _id: "c1", id: "kit", kitId: "k1", description: "Mic Kit Case", status, unitPrice: 50, lineTotal: 200 }),
    row({ _id: "c2", id: "member", modelId: "m-mic", isKitChild: true, childKind: "KIT", parentLineItemId: "kit", quantity: 4, status, lineTotal: 200 }),
    ...(withExtras
      ? [
          row({ _id: "c3", id: "xStock", modelId: "m-clamp", bulkAssetId: "b-clamp", isKitChild: true, childKind: "ACCESSORY", parentLineItemId: "kit", quantity: 2, sortOrder: 1, status, description: "2x Safety Clamp" }),
          row({ _id: "c4", id: "xText", isKitChild: true, childKind: "ACCESSORY", parentLineItemId: "kit", customAccessoryKey: "k:row1", description: "Spare gaffer tape", sortOrder: 2, status }),
        ]
      : []),
  ];
}

/** Mirrors buildDocumentLineItemData's pure core, then structureLineItems. */
function pipeline(docs: Array<Record<string, unknown>>, extraStatus?: string): DocumentLineItem[] {
  const items = docs
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    .map((d) => mapLineItemDoc((extraStatus && d.childKind === "ACCESSORY" ? { ...d, status: extraStatus } : d) as any));
  const tree = reconstructScope(items, indexChildren(items), { unitsByLineItem: indexUnits([]), depth: 2 });
  const attached = attachAssetBulkAssetTree(attachLineItemTree(tree, maps), new Map(), bulkMap);
  const enriched = attached.map((li) => ({ ...li, categoryName: null, supplierName: null, locationName: null })) as unknown as DocumentLineItem[];
  // Positional args: no categories, then no sub-hire groups.
  return structureLineItems(enriched, [], { expandProjectGroups: true, packerSort: false }, []);
}

async function text(el: Parameters<typeof renderPdfPages>[0]) {
  return (await renderPdfPages(el)).fullText;
}
type DocData = ReturnType<typeof makeSpikeData>;
const data = (lines: DocumentLineItem[]): DocData => makeSpikeData({ line_items: lines, total_items: lines.length });

describe("kit extras on documents (full pipeline)", () => {
  it("reconstruction nests the extras beside the members under the kit", () => {
    const [kit] = pipeline(kitDocs("CONFIRMED"));
    const kinds = (kit.childLineItems ?? []).map((c) => `${c.childKind}:${c.id}`).sort();
    expect(kinds).toEqual(["ACCESSORY:xStock", "ACCESSORY:xText", "KIT:member"]);
  });

  it("packing list prints the kit extra under the kit", async () => {
    const t = await text(<PackingListDocument data={data(pipeline(kitDocs("CONFIRMED")))} />);
    expect(t).toMatch(/Mic Kit Case/);
    expect(t).toMatch(/Wireless Mic/);
    expect(t).toMatch(/Safety Clamp/);
    expect(t).toMatch(/Spare gaffer tape/);
    expect(t.search(/Safety Clamp/)).toBeGreaterThan(t.search(/Mic Kit Case/));
    expect(t.search(/Spare gaffer tape/)).toBeGreaterThan(t.search(/Mic Kit Case/));
  });

  it("return sheet keeps it", async () => {
    const t = await text(<ReturnSheetDocument data={data(pipeline(kitDocs("CHECKED_OUT")))} />);
    expect(t).toMatch(/Mic Kit Case/);
    expect(t).toMatch(/Safety Clamp/);
    expect(t).toMatch(/Spare gaffer tape/);
  });

  it("docket keeps it", async () => {
    const t = await text(<DeliveryDocketDocument data={data(pipeline(kitDocs("CHECKED_OUT")))} />);
    expect(t).toMatch(/Mic Kit Case/);
    expect(t).toMatch(/Safety Clamp/);
    expect(t).toMatch(/Spare gaffer tape/);
  });

  it("the kit row's qty counts members only, with or without extras", async () => {
    const kitRowLine = (t: string) => t.split("\n").find((l) => l.includes("Mic Kit Case"));
    const docs: Array<[string, (d: DocData) => Parameters<typeof renderPdfPages>[0], string]> = [
      ["packing list", (d) => <PackingListDocument data={d} />, "CONFIRMED"],
      ["return sheet", (d) => <ReturnSheetDocument data={d} />, "CHECKED_OUT"],
      ["docket", (d) => <DeliveryDocketDocument data={d} />, "CHECKED_OUT"],
    ];
    for (const [name, el, status] of docs) {
      const withX = kitRowLine(await text(el(data(pipeline(kitDocs(status))))));
      const without = kitRowLine(await text(el(data(pipeline(kitDocs(status, false))))));
      expect(withX, name).toBeDefined();
      expect(withX, name).toEqual(without);
    }
  });

  it("an extra follows the same status filter as the kit's members (returned stays on the return sheet; not-yet-out stays off the docket)", async () => {
    // Returned extra on a kit still out: the return sheet keeps it.
    const returned = pipeline(kitDocs("CHECKED_OUT"), "RETURNED");
    const ret = await text(<ReturnSheetDocument data={data(returned)} />);
    expect(ret).toMatch(/Safety Clamp/);
    expect(ret).toMatch(/Spare gaffer tape/);

    // An extra that has not gone out is not delivered: same as an un-deployed member.
    const notOut = pipeline(kitDocs("CHECKED_OUT"), "CONFIRMED");
    const docket = await text(<DeliveryDocketDocument data={data(notOut)} />);
    expect(docket).toMatch(/Wireless Mic/);
    expect(docket).not.toMatch(/Safety Clamp/);
    expect(docket).not.toMatch(/Spare gaffer tape/);
  });

  it("quote prints only the kit row, and the kit total is unchanged by extras", async () => {
    const withX = await text(<QuoteDocument data={data(pipeline(kitDocs("CONFIRMED")))} />);
    const without = await text(<QuoteDocument data={data(pipeline(kitDocs("CONFIRMED", false)))} />);
    expect(withX).toMatch(/Mic Kit Case/);
    expect(withX).not.toMatch(/Safety Clamp/);
    expect(withX).not.toMatch(/Spare gaffer tape/);
    expect(withX).not.toMatch(/Wireless Mic/);
    expect(withX).toMatch(/200\.00/);
    expect(withX).toEqual(without);
  });

  it("invoice prints only the kit row", async () => {
    const t = await text(<InvoiceDocument data={data(pipeline(kitDocs("CONFIRMED")))} />);
    expect(t).toMatch(/Mic Kit Case/);
    expect(t).not.toMatch(/Safety Clamp/);
    expect(t).not.toMatch(/Spare gaffer tape/);
  });
});
