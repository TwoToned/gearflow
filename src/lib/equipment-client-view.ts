/**
 * The Equipment tab's Client view: the quote's own table model
 * (`buildLineItemsTableModel` with `QUOTE_TABLE_CONFIG`) mapped to the slim
 * shape the browser renders. Every cell is the PDF's own cell TEXT, produced
 * by the same functions `LineItemsTable` calls, so the view and the quote
 * cannot disagree about what prints (UX unification §13; R-3.1).
 *
 * Deliberately narrow: no asset, cost, margin or overbooking fields — only
 * what the client's document shows (R-8.12). Pure, so it is unit-tested
 * without a backend and shared by the server action and the parity test.
 *
 * Text lines map to `ClientViewTextRow` (loose in a section) or a
 * `ClientViewChild` with `kind: "text"` (under a group's row): their words and
 * nothing else, exactly as the quote prints them. A category's subtitle is the
 * section's `subtitle`.
 */
import type { DocumentLineItem } from "@/lib/pdfme/types";
import { formatCurrency } from "@/lib/pdfme/plugins/helpers";
import {
  childItemName,
  childQtyText,
  priceGatedCellText,
  qtyCellText,
  textLineText,
  type LineItemsTableModel,
  type TableModelChild,
  type TableModelConfig,
  type TableModelItemRow,
  type TableModelTextRow,
} from "@/lib/react-pdf/line-items-table-model";

export interface ClientViewChild {
  id: string;
  /** `text` = a text line under a group's row: `name` is its words, `qty` is blank. */
  kind: "item" | "text";
  name: string;
  qty: string;
  /** Level 3: a disclosed member's own accessories, as the PDF prints them. */
  children: ClientViewChild[];
}

export interface ClientViewRow {
  kind: "item";
  id: string;
  name: string;
  /** `via Supplier · 3 days @ $50 · accessory of Kit`, the PDF's note lines. */
  subtitle: string | null;
  /** The line's notes, printed under it (markdown-lite source text). */
  notes: string | null;
  qty: string;
  unitPrice: string;
  discount: string;
  total: string;
  isOptional: boolean;
  /** Inside a rolled-up category: the money cells print blank. */
  priceHidden: boolean;
  /** Disclosed Project Group members (never kit members or accessories). */
  children: ClientViewChild[];
}

/** A text line loose in a section: its words, full width, no qty or money. */
export interface ClientViewTextRow {
  kind: "text";
  id: string;
  text: string;
}

export interface ClientViewSection {
  key: string;
  /** `null` for the ungrouped bucket, which prints no header. */
  title: string | null;
  /** The category's subtitle, printed muted under the title; `null` for none. */
  subtitle: string | null;
  /** A rolled-up category's one price, as the PDF's header prints it; `null`
   *  when itemised. Formatted here because the PDF's money formatter is
   *  server-side only. */
  rollupText: string | null;
  rows: Array<ClientViewRow | ClientViewTextRow>;
}

/** The quote's money, from the same source the quote prints its totals from. */
interface ClientViewTotals {
  subtotal: number | null;
  discountAmount: number | null;
  taxAmount: number | null;
  total: number | null;
}

export interface EquipmentClientView {
  sections: ClientViewSection[];
  totals: ClientViewTotals;
}

function rowSubtitle(row: TableModelItemRow): string | null {
  const { item, display } = row;
  const parts = [
    display.showSubhire ? `via ${item.supplierName}` : "",
    display.breakdown,
    item.fromKitName ? `accessory of ${item.fromKitName}` : "",
  ].filter(Boolean);
  return parts.length ? parts.join(" · ") : null;
}

function mapGrandchild(nested: DocumentLineItem): ClientViewChild {
  return { id: nested.id, kind: "item", name: childItemName(nested), qty: String(nested.quantity), children: [] };
}

function mapChild(entry: TableModelChild): ClientViewChild {
  if (entry.isText) return { id: entry.item.id, kind: "text", name: textLineText(entry.item), qty: "", children: [] };
  return {
    id: entry.item.id,
    kind: "item",
    name: childItemName(entry.item),
    qty: childQtyText(entry),
    children: entry.grandchildren.map(mapGrandchild),
  };
}

function mapRow(row: TableModelItemRow, config: TableModelConfig): ClientViewRow {
  const { item, display } = row;
  const money = (key: "unitPrice" | "discount" | "total") => priceGatedCellText({ key }, item, config, display) ?? "";
  return {
    kind: "item",
    id: item.id,
    name: display.itemName,
    subtitle: rowSubtitle(row),
    notes: config.showNotes && item.notes ? item.notes : null,
    qty: qtyCellText(item, display.isKit, config),
    unitPrice: money("unitPrice"),
    discount: money("discount"),
    total: money("total"),
    isOptional: !!item.isOptional,
    priceHidden: !!item.priceHidden,
    children: (row.children ?? []).map(mapChild),
  };
}

/** The table model as the Client view's sections. Container bands never
 *  occur on a quote (it isn't `byContainer`); they're skipped, not mapped. */
export function toClientViewSections(model: LineItemsTableModel, config: TableModelConfig): ClientViewSection[] {
  return model.sections.map((section) => ({
    key: section.key,
    title: section.header?.name ?? null,
    subtitle: section.header?.subtitle ?? null,
    rollupText: section.header?.rollupAmount == null ? null : formatCurrency(section.header.rollupAmount),
    rows: section.rows.flatMap((r): Array<ClientViewRow | ClientViewTextRow> =>
      r.kind === "item" ? [mapRow(r, config)] : r.kind === "text" ? [mapTextRow(r)] : [],
    ),
  }));
}

function mapTextRow(row: TableModelTextRow): ClientViewTextRow {
  return { kind: "text", id: row.item.id, text: row.text };
}
