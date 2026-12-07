/**
 * Text lines and category subtitles through the FULL document pipeline (CLAUDE.md's PDF data-shape rule: a new
 * row kind has independent consumers, so unit tests alone are not enough):
 *
 *   flat Convex docs → mapLineItemDoc → reconstructScope → category/group selects + attachLineItemTree
 *     → enrichDocumentLineItems → structureLineItems (collapse / expand / byContainer)
 *     → filterAndGroupItems + buildLineItemsTableModel → render → pdf-parse text
 *
 * Contract (convex/lib/textLine.ts, FEATUREDOCS/13):
 *  - quote and invoice print the category subtitle under its heading, and every text line in its place (loose in a
 *    category, under a Project Group's row, uncategorised) as words only: no qty, no price;
 *  - the packing list, return sheet, delivery docket and manifest print NO text line (they re-order rows into
 *    packer-walk / case order, so a positional note would land beside the wrong gear);
 *  - the docket's row numbers count gear rows only.
 */
import { describe, it, expect, beforeAll } from "vitest";
import { mapLineItemDoc } from "@/lib/project-line-item-read";
import { indexChildren, reconstructScope } from "@/lib/project-line-item-tree-read";
import { attachLineItemTree, type LineItemAttachMaps } from "@/lib/line-item-tree-read";
import type { ConvexModel } from "@/lib/models-read";
import { enrichDocumentLineItems, serializeDecimals } from "./document-line-items";
import { structureLineItems, type CategoryForStructuring } from "./structure-line-items";
import type { DocumentData, DocumentLineItem } from "./types";
import { buildLineItemsTableModel, filterAndGroupItems, QUOTE_TABLE_CONFIG, type TableModelConfig } from "@/lib/react-pdf/line-items-table-model";
import { QuoteDocument } from "@/lib/react-pdf/quote-document";
import { InvoiceDocument } from "@/lib/react-pdf/invoice-document";
import { PackingListDocument } from "@/lib/react-pdf/packing-list-document";
import { ReturnSheetDocument } from "@/lib/react-pdf/return-sheet-document";
import { DeliveryDocketDocument } from "@/lib/react-pdf/delivery-docket-document";
import { ManifestDocument } from "@/lib/react-pdf/manifest-document";
import { renderPdfPages } from "@/lib/react-pdf/pdf-test-utils";
import { makeSpikeData } from "@/lib/react-pdf/fixture";

const MS = 1_700_000_000_000;
let seq = 0;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function gear(fields: Record<string, unknown>): any {
  seq += 1;
  return {
    _id: `cx${seq}`,
    _creationTime: 1,
    organizationId: "o",
    projectId: "p",
    type: "EQUIPMENT",
    quantity: 1,
    pricingType: "FLAT",
    duration: 1,
    sortOrder: seq * 10,
    status: "CHECKED_OUT",
    checkedOutQuantity: 1,
    createdAt: MS,
    updatedAt: MS,
    ...fields,
  };
}
/** A stored text line: its words and placement only — no quantity, price or status. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function textLine(fields: Record<string, unknown>): any {
  seq += 1;
  return { _id: `cx${seq}`, _creationTime: 1, organizationId: "o", projectId: "p", type: "TEXT", sortOrder: seq * 10, createdAt: MS, updatedAt: MS, ...fields };
}

const LOOSE = "Stage left: delays and fills";
const IN_GROUP = "All mics supplied with clips";
const UNCATEGORISED = "Deliver to the loading dock on Kent St";
const SUBTITLE = "Front of house, arrives Friday";
const TEXTS = [LOOSE, IN_GROUP, UNCATEGORISED];

const lineItemDocs = [
  gear({ id: "y8", modelId: "m-y8", categoryId: "cat-audio", quantity: 8, checkedOutQuantity: 8, unitPrice: 120, lineTotal: 960 }),
  textLine({ id: "tLoose", description: LOOSE, categoryId: "cat-audio" }),
  gear({ id: "k10", modelId: "m-k10", categoryId: "cat-audio", quantity: 2, checkedOutQuantity: 2, unitPrice: 200, lineTotal: 400 }),
  gear({ id: "lectern", description: "Timber lectern", categoryId: "cat-audio", groupId: "g-lectern", showInGroupOnDocs: true }),
  textLine({ id: "tGroup", description: IN_GROUP, categoryId: "cat-audio", groupId: "g-lectern" }),
  gear({ id: "goose", modelId: "m-goose", categoryId: "cat-audio", groupId: "g-lectern" }),
  textLine({ id: "tUncat", description: UNCATEGORISED }),
  gear({ id: "spare", description: "Spare cable kit", unitPrice: 50, lineTotal: 50 }),
];

const MODELS = [
  ["m-y8", "Y8 loudspeaker"],
  ["m-k10", "K10 speaker"],
  ["m-goose", "MX418 gooseneck"],
] as const;
const maps: LineItemAttachMaps = {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  models: new Map(MODELS.map(([id, name]) => [id, { _id: `cm-${id}`, _creationTime: 1, id, organizationId: "o", name, isActive: true } as any as ConvexModel])),
  suppliers: new Map(),
  categories: new Map(),
};
const CAT = { id: "cat-audio", name: "Audio", sortOrder: 0 };
const GROUP = { id: "g-lectern", title: "Lectern package", sortOrder: 0, categoryId: "cat-audio" };

/** buildDocumentLineItemData's categories-with-groups, as it passes them to structureLineItems. */
const categories: CategoryForStructuring[] = [
  {
    ...CAT,
    pricingDisplay: "ITEMISED",
    subtitle: SUBTITLE,
    groups: [{ id: GROUP.id, title: GROUP.title, description: null, quantity: 1, price: 850, discount: null, sortOrder: 0 }],
  },
];

/** buildDocumentLineItemData's pure core + build-document-data's enrichment, on flat docs (no Convex I/O). */
function rawLineItems(): DocumentLineItem[] {
  const lineItems = lineItemDocs.map(mapLineItemDoc);
  const tree = reconstructScope(lineItems, indexChildren(lineItems), { unitsByLineItem: new Map(), depth: 2 });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const withSelects = tree.map((r: any) => ({ ...r, category: r.categoryId ? CAT : null, group: r.groupId ? GROUP : null }));
  const attached = attachLineItemTree(withSelects, maps) as unknown as Array<{ id: string }>;
  return serializeDecimals(enrichDocumentLineItems(attached, new Map(), new Map())) as unknown as DocumentLineItem[];
}

const clientItems = () => structureLineItems(rawLineItems(), categories, { expandProjectGroups: false, packerSort: false });
const packingItems = () => structureLineItems(rawLineItems(), categories, { expandProjectGroups: true, packerSort: true });
const containerItems = () =>
  structureLineItems(rawLineItems(), categories, { expandProjectGroups: true, packerSort: true, byContainer: true, containers: [] });

type PdfElement = Parameters<typeof renderPdfPages>[0];
const render = async (el: PdfElement) => (await renderPdfPages(el)).fullText;
const data = (items: DocumentLineItem[]): DocumentData => makeSpikeData({ line_items: items, total_items: items.length });

/** The text between `a` and the next `b` after it, trimmed. */
function between(text: string, a: string, b: string): string {
  const from = text.indexOf(a);
  expect(from, `"${a}" missing`).toBeGreaterThanOrEqual(0);
  const to = text.indexOf(b, from + a.length);
  expect(to, `"${b}" missing after "${a}"`).toBeGreaterThan(from);
  return text.slice(from + a.length, to).trim();
}

describe("the mapped text line carries no quantity, price or status", () => {
  it("maps to quantity 0, no money and an empty status, type TEXT kept", () => {
    const t = rawLineItems().find((r) => r.id === "tLoose");
    expect(t).toMatchObject({ type: "TEXT", quantity: 0, unitPrice: null, lineTotal: null, status: "", categoryName: "Audio" });
  });
});

describe.each([
  ["quote", (items: DocumentLineItem[]) => <QuoteDocument data={data(items)} />],
  ["invoice", (items: DocumentLineItem[]) => <InvoiceDocument data={data(items)} />],
] as const)("%s: subtitle and text lines print in place, words only", (_doc, element) => {
  let text = "";
  beforeAll(async () => {
    text = await render(element(clientItems()));
  }, 30_000);

  it("prints the category subtitle under its heading, before the section's rows", () => {
    const heading = text.indexOf("Audio");
    const subtitle = text.indexOf(SUBTITLE);
    expect(heading).toBeGreaterThanOrEqual(0);
    expect(subtitle).toBeGreaterThan(heading);
    expect(subtitle).toBeLessThan(text.indexOf("Lectern package"));
  });

  it("prints a text line inside a group under the group's row, among its disclosed members", () => {
    expect(between(text, "Lectern package", IN_GROUP)).toContain("Timber lectern");
    // Words only: nothing (no qty, no price) between it and the next row.
    expect(between(text, IN_GROUP, "Y8 loudspeaker")).toBe("");
  });

  it("prints a loose text line between the lines stored either side of it, with no qty or price", () => {
    expect(text.indexOf("Y8 loudspeaker")).toBeLessThan(text.indexOf(LOOSE));
    expect(between(text, LOOSE, "K10 speaker")).toBe("");
  });

  it("prints an uncategorised text line in the Uncategorized section, with no qty or price", () => {
    expect(text.indexOf("Uncategorized")).toBeLessThan(text.indexOf(UNCATEGORISED));
    expect(between(text, UNCATEGORISED, "Spare cable kit")).toBe("");
  });

  it("still prints the gear's own money", () => {
    expect(text).toContain("$960.00");
    expect(text).toContain("$850.00");
  });
});

describe.each([
  ["packing list", () => <PackingListDocument data={data(packingItems())} />],
  ["return sheet", () => <ReturnSheetDocument data={data(containerItems())} />],
  ["delivery docket", () => <DeliveryDocketDocument data={data(containerItems())} />],
  ["manifest", () => <ManifestDocument data={data(containerItems())} />],
] as const)("%s: prints no text line", (_doc, element) => {
  it("prints the gear and none of the text lines or the subtitle", async () => {
    const text = await render(element());
    expect(text).toContain("Y8 loudspeaker");
    expect(text).toContain("Timber lectern");
    for (const t of [...TEXTS, SUBTITLE]) expect(text, t).not.toContain(t);
  }, 30_000);
});

describe("row numbers and status filters", () => {
  const DOCKET: TableModelConfig = {
    ...QUOTE_TABLE_CONFIG,
    documentType: "delivery-docket",
    showKitChildren: true,
    showPricing: false,
    showRowNumbers: true,
    filterByStatus: ["CHECKED_OUT"],
    byContainer: true,
  };

  it("the docket numbers its gear rows 1..n with no text row among them", () => {
    const rows = buildLineItemsTableModel(containerItems(), DOCKET).sections.flatMap((s) => s.rows);
    expect(rows.some((r) => r.kind === "text")).toBe(false);
    const nums = rows.flatMap((r) => (r.kind === "item" ? [r.rowNum] : []));
    expect(nums).toEqual(nums.map((_, i) => i + 1));
    expect(nums.length).toBeGreaterThan(0);
  });

  it("a quote numbers only its item rows: text rows take no number", () => {
    const rows = buildLineItemsTableModel(clientItems(), { ...QUOTE_TABLE_CONFIG, showRowNumbers: true }).sections.flatMap((s) => s.rows);
    expect(rows.filter((r) => r.kind === "text").map((r) => r.item.id)).toEqual(["tLoose", "tUncat"]);
    const nums = rows.flatMap((r) => (r.kind === "item" ? [r.rowNum] : []));
    expect(nums).toEqual(nums.map((_, i) => i + 1));
  });

  it("a text line never passes a status filter, even if one reached a filtered table", () => {
    const { groups } = filterAndGroupItems(clientItems(), { ...DOCKET, byContainer: false });
    const ids = [...groups.values()].flat().map((i) => i.id);
    expect(ids).not.toContain("tLoose");
    expect(ids).not.toContain("tUncat");
  });
});
