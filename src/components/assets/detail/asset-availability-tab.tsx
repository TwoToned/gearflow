"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useConvex, useConvexAuth } from "convex/react";

import { api } from "../../../../convex/_generated/api";
import { ActionMenu } from "@/components/ui/action-menu";
import { StatusWord } from "@/components/ui/status-word";
import { useFormatters } from "@/components/providers/format-provider";
import { useIsMobile } from "@/hooks/use-mobile";
import { useServerQuery } from "@/hooks/use-server-query";
import { useStableNow } from "@/hooks/use-stable-now";
import { laneSpan, laneWindow, todayPercent } from "@/lib/asset-record";
import { plural } from "@/lib/list-write-toast";
import { buildLocationJobActions } from "@/lib/row-actions/location-tabs";
import { getStatusIntent } from "@/lib/status-colors";
import { formatLabel } from "@/lib/status-labels";
import { OUT_LABEL } from "@/lib/vocabulary";
import { cn } from "@/lib/utils";
import { linkWord } from "./filter-words";

const WEEK = 7 * 86_400_000;

/** One-shot bookings of this unit in a window. `startMs` must be a stable timestamp (it is part of the cache key). */
export function useAssetBookings(orgId: string | undefined, assetId: string, startMs: number, endMs: number) {
  const convex = useConvex();
  const { isAuthenticated } = useConvexAuth();
  return useServerQuery({
    queryKey: ["asset-bookings-strip", orgId, assetId, startMs, endMs],
    queryFn: () => convex.query(api.availability.assetBookings, { orgId: orgId!, assetId, startMs, endMs }),
    enabled: !!orgId && isAuthenticated,
  });
}

type Booking = NonNullable<ReturnType<typeof useAssetBookings>["data"]>[number];

/** The bar's tone: pencilled (enquiry / quoting / quoted) dashed amber, held solid, out red. */
function laneClass(status: string): string {
  if (status === "CHECKED_OUT") return "bg-t-out/80";
  return ["ENQUIRY", "QUOTING", "QUOTED"].includes(status) ? "border border-dashed border-warn bg-warn-soft" : "bg-ink/80";
}

function Lanes({ bookings, win, now, onPick, picked }: { bookings: Booking[]; win: { start: number; end: number }; now: number; onPick: (id: string) => void; picked: string | null }) {
  const today = todayPercent(now, win);
  return (
    <div className="relative rounded-[var(--r)] border border-line bg-paper-2 py-2" role="img" aria-label="Bookings over the coming weeks">
      {today != null ? <span aria-hidden="true" className="absolute inset-y-0 w-px bg-red" style={{ left: `${today}%` }} /> : null}
      {bookings.length === 0 ? <p className="px-3 py-1 text-caption text-muted">No bookings in this window.</p> : bookings.map((b) => {
        const span = laneSpan(b.rentalStartDate, b.rentalEndDate, win);
        return (
          <div key={b.id} className="relative h-6">
            {span ? (
              <button type="button" onClick={() => onPick(b.id)} aria-label={`${b.projectNumber} ${b.projectName}`}
                className={cn("absolute top-1 h-4 min-w-1 rounded-[3px]", laneClass(b.projectStatus), picked === b.id && "ring-2 ring-red")}
                style={{ left: `${span.left}%`, width: `${span.width}%` }} />
            ) : null}
          </div>
        );
      })}
    </div>
  );
}

function BookingRow({ b, picked }: { b: Booking; picked: boolean }) {
  const router = useRouter();
  const { formatDateDayMonth } = useFormatters();
  const range = `${formatDateDayMonth(b.rentalStartDate)}${b.rentalEndDate !== b.rentalStartDate ? ` – ${formatDateDayMonth(b.rentalEndDate)}` : ""}`;
  return (
    <li className={cn("flex min-h-12 items-center gap-3 border-t border-line py-1.5", picked && "bg-elev")}>
      <span className="t-mono min-w-14 shrink-0 whitespace-nowrap text-muted">{b.projectNumber}</span>
      <span className="min-w-0 flex-1">
        <Link href={`/projects/${b.projectId}`} className="block truncate font-medium text-ink hover:text-link hover:underline">{b.projectName}</Link>
        <span className="block truncate text-caption text-muted">{range}{b.clientName ? ` · ${b.clientName}` : ""}</span>
      </span>
      <StatusWord status={{ label: b.projectStatus === "CHECKED_OUT" ? OUT_LABEL : formatLabel(b.projectStatus), intent: getStatusIntent("project", b.projectStatus) }} />
      <ActionMenu label={`${b.projectNumber} actions`} spec={buildLocationJobActions({ onOpen: () => router.push(`/projects/${b.projectId}`), onWarehouse: () => router.push(`/warehouse/${b.projectId}`) })} />
    </li>
  );
}

/**
 * Availability (§9d): an 8-week (4 on a phone) lane strip, `‹ Earlier  Today  Later ›`, a bar per booking
 * (dashed amber while pencilled, red while out) with the Today line, then the bookings as rows with their
 * own ⋯. Past jobs are in History. Reads the existing `availability.assetBookings`.
 */
export function AssetAvailabilityTab({ orgId, assetId, openHistory }: { orgId: string | undefined; assetId: string; openHistory: () => void }) {
  const now = useStableNow();
  const isMobile = useIsMobile();
  const { formatDateDayMonth } = useFormatters();
  const [offset, setOffset] = useState(0);
  const [picked, setPicked] = useState<string | null>(null);
  const weeks = isMobile ? 4 : 8;
  const win = laneWindow(now + offset * weeks * WEEK, weeks);
  const { data } = useAssetBookings(orgId, assetId, win.start, win.end);
  const bookings = [...(data ?? [])].sort((a, b) => a.rentalStartDate.localeCompare(b.rentalStartDate));
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <button type="button" className={linkWord} onClick={() => setOffset((o) => o - 1)}>‹ Earlier</button>
        <button type="button" className={linkWord} onClick={() => setOffset(0)}>Today</button>
        <button type="button" className={linkWord} onClick={() => setOffset((o) => o + 1)}>Later ›</button>
        <span className="text-caption text-muted">{formatDateDayMonth(new Date(win.start))} – {formatDateDayMonth(new Date(win.end - 1))}</span>
      </div>
      <Lanes bookings={bookings} win={win} now={now} onPick={setPicked} picked={picked} />
      <ul>{bookings.map((b) => <BookingRow key={b.id} b={b} picked={picked === b.id} />)}</ul>
      <div className="flex items-center gap-3 border-t border-line pt-2 text-caption text-muted">
        <span>{plural(bookings.length, "booking")} in this window · Past jobs are in <button type="button" className="text-link hover:underline" onClick={openHistory}>History ›</button></span>
      </div>
    </div>
  );
}
