"use client";

import { useMemo, useState } from "react";
import { useIsMobile } from "@/hooks/use-mobile";
import { JobRowSheet } from "@/components/warehouse/job/job-row-sheet";
import { JobDnd, type JobTableDnd } from "@/components/warehouse/job/job-table-dnd";
import { LineRowList, visibleRowIds, type LineRowListSection } from "@/components/ui/line-row";
import type { ActionMenuSpec, FactColumn, LineRowData, RowFlag, RowSelection } from "@/lib/primitives/types";
import type { JobSection } from "@/lib/warehouse-job-rows";
import { INTERNAL_LABEL } from "@/lib/vocabulary";

/** Asset tag · case, Qty, Status (prototype `renderTable`); the row's ⋯ is the last cell. */
const JOB_COLUMNS: FactColumn[] = [
  // The tag cell keeps itself on one line (10-16rem, ellipsis, full text on hover); the item cell truncates.
  { id: "tag", header: "Asset tag · case", nowrap: true },
  { id: "qty", header: "Qty", align: "end", nowrap: true },
  { id: "status", header: "Status", nowrap: true },
];

/** Phone has no status column: the red chips ride the title line, the kit tag leads the sub-line. */
function forPhone(r: LineRowData, onOpen: () => void): LineRowData {
  const kitTag = r.kind === "kit" ? r.tags?.[0] : undefined;
  return {
    ...r, onOpen,
    flags: r.statusFlags, tags: undefined,
    subtitle: [kitTag, r.tags?.includes(INTERNAL_LABEL) ? INTERNAL_LABEL : undefined, r.subtitle].filter(Boolean).join(" · ") || undefined,
  };
}

export type { JobTableDnd };

/** The ids a page feeds `useRowSelection` (sections first, rows in DOM order). */
export function jobRowIds(sections: JobSection[]): string[] {
  return visibleRowIds(toListSections(sections, () => ({})));
}

function toListSections(
  sections: JobSection[],
  extra: (s: JobSection) => Partial<LineRowListSection["section"]>,
): LineRowListSection[] {
  return sections.map((s) => ({ section: { ...s.section, ...extra(s) }, rows: s.rows }));
}

/**
 * ONE table: category groups on To pick, case groups (Loose last) from
 * Prepped, each head carrying its tick-all box, flags and ⋯ (spec §9.2).
 */
export function JobTable({
  sections, selection, sectionMenu, sectionFlags, dnd,
}: {
  sections: JobSection[];
  selection: RowSelection;
  /** Prepped, desktop: drag a row (or accessory row) onto a case head; the Loose head takes it out of a case. */
  dnd?: JobTableDnd;
  /** The case header ⋯ (seal, make active, print label, unpack, remove); category heads have none. */
  sectionMenu?: (s: JobSection) => ActionMenuSpec | undefined;
  /** `Sealed` / `Packing` / `Active` dot-words. */
  sectionFlags?: (s: JobSection) => RowFlag[];
}) {
  const isMobile = useIsMobile();
  const [openId, setOpenId] = useState<string | null>(null);
  const openRow = useMemo(() => sections.flatMap((s) => s.rows).find((r) => r.id === openId) ?? null, [sections, openId]);
  const list = useMemo(
    () =>
      toListSections(sections, (s) => {
        const ids = s.rows.map((r) => r.id);
        const ticked = ids.filter((id) => selection.isSelected(id)).length;
        return {
          menu: sectionMenu?.(s),
          flags: sectionFlags?.(s),
          selectState: ticked === 0 ? "none" : ticked === ids.length ? "all" : "some",
          onToggleSelect: () => {
            const allOn = ticked === ids.length;
            for (const id of ids) if (selection.isSelected(id) === allOn) selection.toggle(id);
          },
        };
      }),
    [sections, selection, sectionMenu, sectionFlags],
  );
  // Phone: a row tap opens the row sheet (§9.4); desktop keeps whole-row open off.
  const phoneList = useMemo(
    () => (isMobile ? list.map((s) => ({ ...s, rows: s.rows.map((r) => forPhone(r, () => setOpenId(r.id))) })) : list),
    [isMobile, list],
  );
  return (
    <>
      {dnd && !isMobile ? (
        <JobDnd dnd={dnd} sections={sections} selection={selection}>
          {(w) => <LineRowList sections={phoneList} columns={JOB_COLUMNS} selection={selection} wrapRow={w.wrapRow} wrapChild={w.wrapRow} wrapSection={w.wrapSection} dragHandle={w.dragHandle} />}
        </JobDnd>
      ) : (
        <LineRowList sections={phoneList} columns={JOB_COLUMNS} selection={selection} />
      )}
      {isMobile && (
        <JobRowSheet
          row={openRow}
          open={openRow !== null}
          onOpenChange={(o) => !o && setOpenId(null)}
          selected={openRow ? selection.isSelected(openRow.id) : false}
          onToggleSelect={() => openRow && selection.toggle(openRow.id)}
        />
      )}
    </>
  );
}
