"use client";

import * as React from "react";
import { useRouter } from "next/navigation";

import { BulkBar } from "@/components/ui/bulk-bar";
import { EmptyState } from "@/components/ui/empty-state";
import { LineRowList, visibleRowIds } from "@/components/ui/line-row";
import { ListSegments } from "@/components/ui/list-page-parts";
import { inKitSegment, KIT_SEGMENTS, type KitMember, type KitSegmentKey } from "@/lib/kit-record";
import { KitAccessories } from "./kit-accessories";
import { plural } from "@/lib/list-write-toast";
import { useRowSelection } from "@/lib/primitives/use-row-selection";
import type { ActionMenuSpec, BulkAction, FactColumn, LineRowData } from "@/lib/primitives/types";
import { cn } from "@/lib/utils";

const COLUMNS: FactColumn[] = [
  { id: "position", header: "Position" },
  { id: "qty", header: "Qty", align: "end" },
  { id: "status", header: "State" },
];

const link = "text-table-cell font-medium text-link hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red";

/** One member row: tag · model · position · ×qty, and the dot-word `Present` / `Missing` the server's derived state names. */
function rowOf(m: KitMember, menu: ActionMenuSpec, open: (m: KitMember) => void): LineRowData {
  return {
    id: m.rowId,
    kind: "gear",
    title: m.tag,
    subtitle: m.name || undefined,
    facts: { position: { kind: "text", label: m.position ?? "—" }, qty: { kind: "text", label: m.quantity != null ? `×${m.quantity}` : "—" } },
    status: m.missing ? { label: "Missing", intent: "error" } : m.onJob ? { label: m.onJob, intent: "warning" } : { label: "Present", intent: "success" },
    menu,
    onOpen: () => open(m),
  };
}

/**
 * Contents (§9n): the kit's serialised and bulk members, `All Missing Serialised Bulk`, checkboxes, a
 * row ⋯ and a bulk bar. Present / Missing is the server's derived state, never a stored flag, so there is
 * no `Mark missing` verb (it would be a second source of truth).
 */
export function KitContentsTab({ kitId, orgId, mayUpdate, members, menu, bulk, onAdd, onAddBulk, onCheck, onSelection }: {
  kitId: string;
  orgId: string | undefined;
  /** `kit:update`: the Accessories section's edit controls are absent without it. */
  mayUpdate: boolean;
  members: KitMember[];
  menu: (m: KitMember) => ActionMenuSpec;
  bulk: (rows: KitMember[]) => BulkAction[];
  onAdd?: () => void;
  onAddBulk?: () => void;
  /** `Check by scanning ›`: the Scan page's check form on this kit. */
  onCheck?: () => void;
  onSelection: (n: number) => void;
}) {
  const router = useRouter();
  const [seg, setSeg] = React.useState<KitSegmentKey>("all");
  const shown = members.filter((m) => inKitSegment(m, seg));
  const rows = shown.map((m) => rowOf(m, menu(m), (x) => router.push(x.kind === "asset" ? `/assets/registry/${x.memberId}` : `/assets/registry/${x.memberId}?type=bulk`)));
  const selection = useRowSelection(visibleRowIds([{ section: { id: "members", title: "" }, rows, headless: true }]));
  React.useEffect(() => { onSelection(selection.count); return () => onSelection(0); }, [selection.count, onSelection]);
  const segments = KIT_SEGMENTS.filter((s) => s.key !== "missing" || members.some((m) => m.missing)).map((s) => ({ key: s.key, label: s.label, count: members.filter((m) => inKitSegment(m, s.key)).length }));
  const chosen = members.filter((m) => selection.selected.has(m.rowId));

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <ListSegments segments={segments} value={seg} onChange={(k) => setSeg(k as KitSegmentKey)} />
        <span className="flex-1" />
        {onCheck ? <button type="button" className={cn(link)} onClick={onCheck}>Check by scanning ›</button> : null}
        {onAdd ? <button type="button" className={cn(link)} onClick={onAdd}>Add items…</button> : null}
        {onAddBulk ? <button type="button" className={cn(link)} onClick={onAddBulk}>Add bulk item…</button> : null}
      </div>
      {members.length === 0 ? (
        <EmptyState title="Nothing in this kit" description="Add the tracked assets and bulk stock that travel in this case." />
      ) : (
        <LineRowList rows={rows} columns={COLUMNS} selection={selection} itemHeader="Tag" />
      )}
      <div className="flex items-center gap-3 border-t border-line pt-2 text-caption text-muted">
        <span>{plural(shown.length, "item")}{members.some((m) => m.missing) ? ` · ${members.filter((m) => m.missing).length} missing` : ""}</span>
      </div>
      <KitAccessories kitId={kitId} orgId={orgId} canEdit={mayUpdate} />
      {selection.count > 0 ? <BulkBar selection={selection} actions={bulk(chosen)} noun="item" /> : null}
    </div>
  );
}
