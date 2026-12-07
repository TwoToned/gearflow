"use client";

/**
 * The desktop timeline: one list per day under a day header (`Tue 11 Nov ·
 * load in`, with that day's counts). Rows are the one `LineRow`; crew expand
 * under their service. The columns are fixed-layout so the lists line up
 * across days; only the first list prints a header row. Every short fact is ONE
 * line (the cells `whitespace-nowrap` / `truncate`): nothing wraps per word.
 */
import { LineRowList, type RowExpansion } from "@/components/ui/line-row";
import { dayChargeTotal, dayLabel, filledOf, crewShort, type DayGroup } from "@/lib/logistics-model";
import { formatCurrency } from "@/lib/formatters";
import type { FactColumn, LineRowData, RowSelection } from "@/lib/primitives/types";
import { cn } from "@/lib/utils";
import { logisticsLeadColumn } from "./service-rows";
import { TypeGlyph } from "./service-cells";
import { TransportStopRow } from "./transport-stop-row";

function dayNote(key: string, loadIn: string, loadOut: string): string {
  if (key && key === loadIn && key === loadOut) return "load in and out";
  if (key && key === loadIn) return "load in";
  if (key && key === loadOut) return "load out";
  return "";
}

const plural = (n: number, one: string, many: string) => n + (n === 1 ? one : many);

/** `2 services · 3 crew · 1 sub-hire stop`, and how many crew the day is still short. */
function dayCounts(group: DayGroup): { counts: string[]; needed: number } {
  const live = group.services.filter((s) => s.status !== "CANCELLED");
  const crew = live.reduce((n, s) => n + filledOf(s).length, 0);
  const stops = group.stops?.length ?? 0;
  const counts = [
    live.length > 0 || stops === 0 ? plural(live.length, " service", " services") : "",
    crew ? crew + " crew" : "",
    stops ? plural(stops, " sub-hire stop", " sub-hire stops") : "",
  ].filter(Boolean);
  return { counts, needed: live.reduce((n, s) => n + crewShort(s), 0) };
}

function DayHeader({ group, note }: { group: DayGroup; note: string }) {
  const { counts, needed } = dayCounts(group);
  const charge = dayChargeTotal(group.services);
  return (
    <div className="mt-4 flex items-baseline gap-3 first:mt-1">
      <h3 className="t-overline text-ink">
        {dayLabel(group.key)}
        {note && <span className="font-normal text-muted">{" · " + note}</span>}
      </h3>
      <span className="t-mono text-caption text-muted">{counts.join(" · ")}</span>
      {needed > 0 && <span className="text-caption font-medium text-t-out">{needed + " needed"}</span>}
      {/* The day's charge on the quote (never a cost): blank when nothing that day is priced. */}
      {charge != null && <span className="t-mono ml-auto text-caption text-ink-2">{formatCurrency(charge)}</span>}
    </div>
  );
}

export function Timeline({
  groups, rowFor, columns, selection, loadInDay, loadOutDay, onOpenOrder, expansion,
}: {
  onOpenOrder: (subHireId: string) => void;
  groups: DayGroup[];
  rowFor: (id: string) => LineRowData;
  columns: FactColumn[];
  selection: RowSelection;
  loadInDay: string;
  loadOutDay: string;
  expansion?: RowExpansion;
}) {
  const typeById = new Map(groups.flatMap((g) => g.services).map((s) => [s.id, s.type]));
  const glyph = (row: LineRowData) => {
    const type = typeById.get(row.id);
    return type ? <TypeGlyph type={type} /> : null;
  };
  return (
    <div>
      {groups.map((g, i) => (
        <section key={g.key || "unscheduled"} aria-label={dayLabel(g.key)}>
          <DayHeader group={g} note={dayNote(g.key, loadInDay, loadOutDay)} />
          {g.services.length > 0 && (
            <LineRowList
              rows={g.services.map((s) => rowFor(s.id))}
              columns={columns}
              selection={selection}
              itemHeader="Service"
              leading={glyph}
              leadColumn={logisticsLeadColumn}
              expansion={expansion}
              className={cn(
                "table-fixed",
                // Fixed, one-line columns (the redesign): When 128 · Crew 232 · Charge 96 · Status 132 · ⋯ 48; the title takes the rest.
                "[&_:is(td,th):nth-child(2)]:w-32 [&_:is(td,th):nth-child(4)]:w-[232px] [&_:is(td,th):nth-child(5)]:w-24 [&_:is(td,th):nth-last-child(2)]:w-[132px] [&_:is(td,th):nth-last-child(1)]:w-12",
                i > 0 && "[&_thead]:hidden",
              )}
            />
          )}
          {g.stops?.map((st) => <TransportStopRow key={st.id} stop={st} onOpen={onOpenOrder} />)}
        </section>
      ))}
    </div>
  );
}
