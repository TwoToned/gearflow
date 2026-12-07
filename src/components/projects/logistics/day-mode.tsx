"use client";

/**
 * Phone day mode (spec 8, D4): the same services as the desktop timeline, one
 * day at a time. Day chips (a red count where crew are needed), then cards
 * with the call time in mono, status, where + Directions, the note, and the
 * service's crew as lines, each with its status menu (a hand-set, no mail),
 * then `+ Add crew` (the redesign, 2026-12: the crew live ON their card, never
 * a second list beneath). Tap a card to edit. This REPLACES the old `/runsheet`
 * page: one rendering of one data set, and there is no read-only fork of it.
 */
import { useFormatters } from "@/components/providers/format-provider";
import { PersonAvatar } from "@/components/ui/avatar";
import { Checkbox } from "@/components/ui/checkbox";
import { ActionMenu } from "@/components/ui/action-menu";
import { StatusWord } from "@/components/ui/status-word";
import {
  crewShort, dayShortLabel, rateText, whenText,
  type DayGroup, type LogisticsService,
} from "@/lib/logistics-model";
import { CrewStatusMenu } from "./crew-ui";
import type { ActionMenuSpec, RowSelection } from "@/lib/primitives/types";
import { cn } from "@/lib/utils";
import { crewText, personName, serviceStatusValue, whereLine } from "./service-rows";
import { TransportStopRow } from "./transport-stop-row";

/** `Tuesday 11 November`: the day heading, in the org's locale (UTC: a service day is a date, not an instant). */
const longDayOf = (key: string, locale: string): string => new Intl.DateTimeFormat(locale, { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(key));

export function directionsHref(s: LogisticsService): string | null {
  if (s.latitude == null || s.longitude == null) return null;
  return "https://www.google.com/maps/dir/?api=1&destination=" + s.latitude + "," + s.longitude;
}

function DayChip({ group, active, onClick }: { group: DayGroup; active: boolean; onClick: () => void }) {
  const need = group.services.reduce((n, s) => n + crewShort(s), 0);
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        "inline-flex min-h-11 shrink-0 items-center gap-1.5 px-2 text-ui-text",
        active ? "font-medium text-ink underline decoration-red decoration-2 underline-offset-[6px]" : "text-muted",
      )}
    >
      {group.key ? dayShortLabel(group.key) : "TBC"}
      {need > 0 && <span className="t-mono text-caption font-medium text-t-out">{need}</span>}
    </button>
  );
}

/** The service's crew, one line each (name, role · rate, status menu), then `+ Add crew`. */
function CrewLines({
  s, onSetStatus, onAddCrew,
}: { s: LogisticsService; onSetStatus?: (id: string, current: string, status: string) => void; onAddCrew?: () => void }) {
  const people = s.crewAssignments;
  const short = crewShort(s);
  if (people.length === 0 && !s.crewCountRequired && !onAddCrew) return null;
  return (
    <div className="mt-2">
      {people.map((a) => (
        <div key={a.id} className="flex min-h-11 items-center gap-2">
          <PersonAvatar name={personName(a)} src={a.crewMember.image ?? undefined} className="size-7" />
          <div className="min-w-0 flex-1">
            <div className="truncate text-ui-text text-ink">{personName(a)}</div>
            {(s.crewRole?.name || rateText(a)) && (
              <div className="truncate text-caption text-muted">{[s.crewRole?.name, rateText(a)].filter(Boolean).join(" · ")}</div>
            )}
          </div>
          <CrewStatusMenu status={a.status} name={personName(a)} onSelect={onSetStatus ? (st) => onSetStatus(a.id, a.status, st) : undefined} />
        </div>
      ))}
      {onAddCrew ? (
        <button type="button" onClick={onAddCrew} className={cn("inline-flex min-h-11 items-center text-caption font-medium", short ? "text-t-out" : "text-link")}>
          {short ? `+ Add crew · ${short} needed` : "+ Add crew"}
        </button>
      ) : short ? (
        <div className="text-caption font-medium text-t-out">{crewText(s) + " · " + short + " needed"}</div>
      ) : null}
    </div>
  );
}

function DayCard({
  s, selection, menu, onOpen, onSetCrewStatus, onAddCrew,
}: {
  s: LogisticsService;
  selection: RowSelection;
  menu?: ActionMenuSpec;
  onOpen: () => void;
  onSetCrewStatus?: (id: string, current: string, status: string) => void;
  onAddCrew?: () => void;
}) {
  const directions = directionsHref(s);
  const when = whenText(s);
  return (
    <div
      data-row-id={s.id}
      onClick={(e) => {
        if (!(e.target as HTMLElement).closest("button, a, [role='checkbox'], [role='menu']")) onOpen();
      }}
      className="cursor-pointer border-t border-line px-1 py-3"
    >
      <div className="flex items-center gap-1">
        <Checkbox
          aria-label={"Select " + s.title}
          checked={selection.isSelected(s.id)}
          onClick={(e) => {
            e.preventDefault();
            selection.toggle(s.id, { shift: e.shiftKey });
          }}
          className="[&>span]:size-[22px]"
        />
        {/* The call time leads when there is one; otherwise the NAME is the headline (never "No time"). */}
        {when ? (
          <span className="t-mono min-w-0 flex-1 text-[18px] font-semibold text-ink">{when}</span>
        ) : (
          <span className="min-w-0 flex-1 truncate text-[18px] font-semibold text-ink">{s.title}</span>
        )}
        <StatusWord status={serviceStatusValue(s)} />
        {menu && <ActionMenu spec={menu} label={s.title + " actions"} />}
      </div>
      <div className="pl-9">
        {when ? (
          <div className="truncate text-ui-text font-medium text-ink">{s.title}</div>
        ) : (
          <div className="text-caption text-muted">No time set</div>
        )}
        {whereLine(s) && <div className="truncate text-caption text-muted">{whereLine(s)}</div>}
        {directions && (
          <a href={directions} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center text-caption text-link">
            Directions
          </a>
        )}
        {s.notes && <div className="truncate text-caption text-muted">{s.notes}</div>}
        <CrewLines s={s} onSetStatus={onSetCrewStatus} onAddCrew={onAddCrew} />
      </div>
    </div>
  );
}

export function DayMode({
  groups, day, onDay, selection, menuFor, onOpen, onOpenOrder, footer, onSetCrewStatus, onAddCrew,
}: {
  /** Absent = the caller cannot add crew: no `+ Add crew` link. */
  onAddCrew?: (serviceId: string) => void;
  /** Under the day's crew: `Offer all · n`, `Call sheet · Message crew`. */
  footer?: React.ReactNode;
  /** Absent = the caller cannot edit crew: the status stays a plain word. */
  onSetCrewStatus?: (assignmentId: string, current: string, status: string) => void;
  onOpenOrder: (subHireId: string) => void;
  groups: DayGroup[];
  day: string;
  onDay: (key: string) => void;
  selection: RowSelection;
  menuFor: (s: LogisticsService) => ActionMenuSpec | undefined;
  onOpen: (s: LogisticsService) => void;
}) {
  const { config } = useFormatters();
  const current = groups.find((g) => g.key === day) ?? groups[0];
  if (!current) return null;
  return (
    <div>
      <div role="group" aria-label="Day" className="no-scrollbar -mx-1 flex overflow-x-auto border-b border-line">
        {groups.map((g) => (
          <DayChip key={g.key || "tbc"} group={g} active={g.key === current.key} onClick={() => onDay(g.key)} />
        ))}
      </div>
      <h2 className="t-overline px-1 pt-3 text-ink">
        {current.key ? longDayOf(current.key, config.locale) : "Unscheduled"}
        <span className="font-normal text-muted">{` · ${current.services.length} ${current.services.length === 1 ? "service" : "services"}`}</span>
      </h2>
      {current.services.length === 0 && !current.stops?.length && <p className="p-4 text-muted">Nothing on this day.</p>}
      {current.services.map((s) => (
        <DayCard
          key={s.id}
          s={s}
          selection={selection}
          menu={menuFor(s)}
          onOpen={() => onOpen(s)}
          onSetCrewStatus={onSetCrewStatus}
          onAddCrew={onAddCrew ? () => onAddCrew(s.id) : undefined}
        />
      ))}
      {current.stops?.map((st) => <TransportStopRow key={st.id} stop={st} onOpen={onOpenOrder} />)}
      {footer}
    </div>
  );
}
