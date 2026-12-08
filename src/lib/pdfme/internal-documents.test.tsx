/**
 * Internal lines through the FULL document pipeline (CLAUDE.md's PDF data-shape rule):
 *
 *   flat Convex docs → mapLineItemDoc → reconstructScope → selects + attachLineItemTree → enrichDocumentLineItems
 *     → derived `internal` stamp (buildInternalIndex, as buildDocumentLineItemData does) → structureLineItems
 *     → render through the real doc components → pdf-parse text
 *
 * Contract (convex/lib/internalLine.ts): quote and invoice omit every Internal line, Internal Project Group,
 * Internal category (name and subtitle) and the text lines inside them; the warehouse docs (pull slip /
 * packing list, delivery docket, return sheet) STILL list Internal gear.
 */
import { describe, it, expect, beforeAll } from "vitest";
import { mapLineItemDoc } from "@/lib/project-line-item-read";
import { indexChildren, reconstructScope } from "@/lib/project-line-item-tree-read";
import { attachLineItemTree, type LineItemAttachMaps } from "@/lib/line-item-tree-read";
import type { ConvexModel } from "@/lib/models-read";
import { buildInternalIndex } from "../../../convex/lib/internalLine";
import { enrichDocumentLineItems, serializeDecimals } from "./document-line-items";
import { structureLineItems, type CategoryForStructuring } from "./structure-line-items";
import type { DocumentData, DocumentLineItem } from "./types";
import { QuoteDocument } from "@/lib/react-pdf/quote-document";
import { InvoiceDocument } from "@/lib/react-pdf/invoice-document";
import { PackingListDocument } from "@/lib/react-pdf/packing-list-document";
import { ReturnSheetDocument } from "@/lib/react-pdf/return-sheet-document";
import { DeliveryDocketDocument } from "@/lib/react-pdf/delivery-docket-document";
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
    unitPrice: 100,
    lineTotal: 100,
    createdAt: MS,
    updatedAt: MS,
    ...fields,
  };
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function textLine(fields: Record<string, unknown>): any {
  seq += 1;
  return { _id: `cx${seq}`, _creationTime: 1, organizationId: "o", projectId: "p", type: "TEXT", sortOrder: seq * 10, createdAt: MS, updatedAt: MS, ...fields };
}

const VISIBLE = "Visible desk";
const VISIBLE_GROUP = "Visible package";
const INT_LINE = "Rigging spare kit";
const INT_GROUP = "Secret group title";
const INT_GROUP_MEMBER = "Secret group member";
const INT_GROUP_NOTE = "Secret group note";
const INT_CAT = "Backline vault";
const INT_CAT_SUB = "Hidden category subtitle";
const INT_CAT_LINE = "Vault amp";
const EMPTY_CAT = "Only internal here";
const INT_KIT_MEMBER = "Rigging kit member";

const baseDocs = () => [
  gear({ id: "vis", description: VISIBLE, categoryId: "cat-a" }),
  gear({ id: "int", description: INT_LINE, categoryId: "cat-a", internal: true }),
  gear({ id: "intMember", description: INT_KIT_MEMBER, categoryId: "cat-a", isKitChild: true, childKind: "KIT", parentLineItemId: "int" }),
  gear({ id: "visG", description: VISIBLE_GROUP + " member", categoryId: "cat-a", groupId: "g-vis" }),
  gear({ id: "gm", description: INT_GROUP_MEMBER, categoryId: "cat-a", groupId: "g-int" }),
  textLine({ id: "gnote", description: INT_GROUP_NOTE, categoryId: "cat-a", groupId: "g-int" }),
  gear({ id: "cl", description: INT_CAT_LINE, categoryId: "cat-int" }),
  gear({ id: "empt", description: "Quiet internal line", categoryId: "cat-empty", internal: true }),
];

const GROUPS = [
  { id: "g-vis", title: VISIBLE_GROUP, categoryId: "cat-a", internal: undefined as true | undefined },
  { id: "g-int", title: INT_GROUP, categoryId: "cat-a", internal: true as true | undefined },
];
const CATS = [
  { id: "cat-a", name: "Audio", sortOrder: 0, internal: undefined as true | undefined, subtitle: "Visible subtitle" },
  { id: "cat-int", name: INT_CAT, sortOrder: 1, internal: true as true | undefined, subtitle: INT_CAT_SUB },
  { id: "cat-empty", name: EMPTY_CAT, sortOrder: 2, internal: undefined as true | undefined, subtitle: "Empty cat subtitle" },
];

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const maps: LineItemAttachMaps = { models: new Map(), suppliers: new Map(), categories: new Map() } as any as LineItemAttachMaps;
void ({} as ConvexModel);

/** buildDocumentLineItemData's pure core, on flat docs, including its derived Internal stamp. */
function build(docs: ReturnType<typeof baseDocs>, cats = CATS, groups = GROUPS) {
  const idx = buildInternalIndex(
    docs.map((d) => ({ id: d.id, internal: d.internal, groupId: d.groupId, categoryId: d.categoryId, parentLineItemId: d.parentLineItemId })),
    groups.map((g) => ({ id: g.id, internal: g.internal, categoryId: g.categoryId })),
    cats.map((c) => ({ id: c.id, internal: c.internal })),
  );
  const mapped = docs.map(mapLineItemDoc);
  const tree = reconstructScope(mapped, indexChildren(mapped), { unitsByLineItem: new Map(), depth: 2 });
  const catSel = new Map(cats.map((c) => [c.id, { id: c.id, name: c.name, sortOrder: c.sortOrder }]));
  const grpSel = new Map(groups.map((g) => [g.id, { id: g.id, title: g.title, sortOrder: 0, categoryId: g.categoryId }]));
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const stamp = (rows: any[]): any[] =>
    rows.map((r) => ({
      ...r,
      internal: idx.line(r.id).internal,
      category: r.categoryId ? catSel.get(r.categoryId) ?? null : null,
      group: r.groupId ? grpSel.get(r.groupId) ?? null : null,
      ...(Array.isArray(r.childLineItems) ? { childLineItems: stamp(r.childLineItems) } : {}),
    }));
  const attached = attachLineItemTree(stamp(tree), maps) as unknown as Array<{ id: string }>;
  const items = serializeDecimals(enrichDocumentLineItems(attached, new Map(), new Map())) as unknown as DocumentLineItem[];
  const structCats: CategoryForStructuring[] = cats.map((c) => ({
    id: c.id,
    name: c.name,
    sortOrder: c.sortOrder,
    pricingDisplay: "ITEMISED",
    subtitle: c.subtitle,
    internal: idx.category(c.id),
    groups: groups
      .filter((g) => g.categoryId === c.id)
      .map((g) => ({ id: g.id, title: g.title, description: null, quantity: 1, price: 500, discount: null, sortOrder: 0, internal: idx.group(g.id).internal })),
  }));
  return { items, cats: structCats };
}

const render = async (el: Parameters<typeof renderPdfPages>[0]) => (await renderPdfPages(el)).fullText;
const data = (items: DocumentLineItem[]): DocumentData => makeSpikeData({ line_items: items, total_items: items.length });
const clientItems = (b: ReturnType<typeof build>) => structureLineItems(b.items, b.cats, { omitInternal: true });
const packingItems = (b: ReturnType<typeof build>) => structureLineItems(b.items, b.cats, { expandProjectGroups: true, packerSort: true });
const containerItems = (b: ReturnType<typeof build>) =>
  structureLineItems(b.items, b.cats, { expandProjectGroups: true, packerSort: true, byContainer: true, containers: [] });

const HIDDEN = [INT_LINE, INT_KIT_MEMBER, INT_GROUP, INT_GROUP_MEMBER, INT_GROUP_NOTE, INT_CAT, INT_CAT_SUB, INT_CAT_LINE, "Quiet internal line", EMPTY_CAT, "Empty cat subtitle"];

describe("the derived stamp", () => {
  it("stamps lines by own flag, group, category and parent", () => {
    const b = build(baseDocs());
    const by = (id: string) => b.items.find((i) => i.id === id)?.internal;
    expect(by("vis")).toBe(false);
    expect(by("int")).toBe(true);
    expect(by("gm")).toBe(true);
    expect(by("gnote")).toBe(true);
    expect(by("cl")).toBe(true);
  });
});

describe.each([
  ["quote", (items: DocumentLineItem[]) => <QuoteDocument data={data(items)} />],
  ["invoice", (items: DocumentLineItem[]) => <InvoiceDocument data={data(items)} />],
] as const)("%s omits Internal", (_doc, element) => {
  let text = "";
  beforeAll(async () => {
    text = await render(element(clientItems(build(baseDocs()))));
  }, 30_000);

  it("prints the visible rows", () => {
    expect(text).toContain(VISIBLE);
    expect(text).toContain(VISIBLE_GROUP);
    expect(text).toContain("Visible subtitle");
  });

  it("prints nothing of the internal line, group, category, their subtitle or text lines", () => {
    for (const t of HIDDEN) expect(text, t).not.toContain(t);
  });
});

describe("a category left empty by omission loses its head", () => {
  it("drops the head of a non-internal category whose lines are all internal", () => {
    const rows = clientItems(build(baseDocs()));
    expect(rows.some((r) => r.categoryName === EMPTY_CAT)).toBe(false);
    expect(rows.some((r) => r.categoryName === "Audio")).toBe(true);
  });
});

describe("an all-internal job's quote still renders", () => {
  it("renders with no internal text", async () => {
    const docs = [
      gear({ id: "a", description: INT_LINE, categoryId: "cat-int" }),
      gear({ id: "b", description: "Second internal", categoryId: "cat-empty", internal: true }),
    ];
    const rows = clientItems(build(docs, CATS, []));
    expect(rows).toEqual([]);
    const text = await render(<QuoteDocument data={data(rows)} />);
    expect(text).not.toContain(INT_LINE);
    expect(text).not.toContain(INT_CAT);
  }, 30_000);
});

describe.each([
  ["packing list", (b: ReturnType<typeof build>) => <PackingListDocument data={data(packingItems(b))} />],
  ["return sheet", (b: ReturnType<typeof build>) => <ReturnSheetDocument data={data(containerItems(b))} />],
  ["delivery docket", (b: ReturnType<typeof build>) => <DeliveryDocketDocument data={data(containerItems(b))} />],
] as const)("%s still lists Internal gear", (_doc, element) => {
  it("prints internal lines, group members and category lines", async () => {
    const text = await render(element(build(baseDocs())));
    expect(text).toContain(VISIBLE);
    expect(text).toContain(INT_LINE);
    expect(text).toContain(INT_CAT_LINE);
    expect(text).toContain(INT_GROUP_MEMBER);
  }, 30_000);
});
