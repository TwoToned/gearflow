"use client";

/**
 * The Logistics days (direction A, "One card per day", approved 2026-12): every day of the job is ONE
 * card, its head the date, the amber load-in / load-out tag and the day's summary (`3 services · 4 crew ·
 * $160`, the charge on the quote, never a cost), its body the day's services in call order and the
 * derived sub-hire stops. Desktop rows are one line on a fixed grid; a phone stacks them. Replaces the
 * timeline's per-day tables and the phone's day chips: one rendering of one data set.
 */
import { useIsMobile } from "@/hooks/use-mobile";
import { dayLabel, type DayGroup } from "@/lib/logistics-model";
import type { TransportStop } from "@/lib/logistics-transport";
import { cn } from "@/lib/utils";
import type { ScheduleSnapshot } from "./dates-sheet";
import { daySummary, dayTag } from "./day-card-model";
import { money } from "./service-cells";
import { DAY_ROW_GRID, ServiceDayRow, ServicePhoneRow, type ServiceRowDeps } from "./service-day-row";

function DayHead({ group, tag, phone }: { group: DayGroup; tag: string; phone: boolean }) {
  const sum = daySummary(group);
  const charge = sum.charge != null ? money(sum.charge) : "";
  return (
    <div className={cn("flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 bg-paper-2", phone ? "px-3.5 py-3" : "px-5 py-3.5")}>
      <h3 className="flex items-baseline gap-3">
        <span className={cn("font-display font-extrabold text-ink", phone ? "text-[16px]" : "text-[18px]")}>{dayLabel(group.key)}</span>
        {tag && <span className="text-ui-text font-normal text-warn max-md:text-caption">{tag}</span>}
      </h3>
      <span className="flex items-baseline gap-2 text-ui-text text-muted max-md:text-caption">
        {/* A phone keeps the day's money only (the mockup); a desktop leads with the counts. */}
        {!phone && <span>{[sum.counts, charge].filter(Boolean).join(" · ")}</span>}
        {phone && charge && <span className="t-mono">{charge}</span>}
        {sum.needed > 0 && <span className="font-medium text-t-out">{`${sum.needed} needed`}</span>}
      </span>
    </div>
  );
}

/** A derived sub-hire collect / return run: read-only, no money, no status; its one action opens the order. */
function StopRow({ stop, onOpen, phone }: { stop: TransportStop; onOpen: (subHireId: string) => void; phone: boolean }) {
  const open = (
    <button type="button" onClick={() => onOpen(stop.subHireId)} aria-label={"Open order " + stop.orderNumber} className="text-link hover:underline">
      open order
    </button>
  );
  const body = (
    <div className="min-w-0">
      <div className="truncate text-[15px] font-semibold text-ink-2">{stop.title}</div>
      <div className="text-caption text-muted"><span className="t-mono">{stop.orderNumber}</span>{" · "}{open}</div>
    </div>
  );
  if (phone) return <div data-stop-id={stop.id} className="border-t border-line px-3.5 py-3">{body}</div>;
  return (
    <div data-stop-id={stop.id} className={cn(DAY_ROW_GRID, "border-t border-line px-5 py-3")}>
      <span aria-hidden="true" />
      <span className="text-ui-text text-muted">Sub-hire</span>
      {body}
    </div>
  );
}

export function DayCard({ group, schedule, d, onOpenOrder }: { group: DayGroup; schedule: ScheduleSnapshot; d: ServiceRowDeps; onOpenOrder: (subHireId: string) => void }) {
  const phone = useIsMobile();
  const Row = phone ? ServicePhoneRow : ServiceDayRow;
  return (
    <section aria-label={dayLabel(group.key)} className="overflow-hidden rounded-[var(--r)] border border-line bg-card">
      <DayHead group={group} tag={dayTag(group.key, schedule)} phone={phone} />
      {group.services.map((s) => <Row key={s.id} s={s} d={d} />)}
      {group.stops?.map((st) => <StopRow key={st.id} stop={st} onOpen={onOpenOrder} phone={phone} />)}
    </section>
  );
}

export function DayCards({ groups, schedule, d, onOpenOrder }: { groups: DayGroup[]; schedule: ScheduleSnapshot; d: ServiceRowDeps; onOpenOrder: (subHireId: string) => void }) {
  return (
    <div className="flex flex-col gap-5 max-md:gap-4">
      {groups.map((g) => <DayCard key={g.key || "unscheduled"} group={g} schedule={schedule} d={d} onOpenOrder={onOpenOrder} />)}
    </div>
  );
}
