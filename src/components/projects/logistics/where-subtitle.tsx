"use client";

/**
 * The Logistics row's where-line as a node (L8): a pin, the address · truck · vehicle · note text, and a
 * `Directions` link when the service has coordinates. The text is the SAME `whereLine` the plain subtitle prints
 * (one derivation); only the icon and link are added, so a row with neither reads exactly as before.
 */
import { MapPin } from "lucide-react";
import type { ReactNode } from "react";

import type { LogisticsService } from "@/lib/logistics-model";
import { directionsHref } from "./day-mode";
import { whereLine } from "./service-rows";

export function whereSubtitle(s: LogisticsService, truckInWhen: boolean): ReactNode | undefined {
  const where = whereLine(s, { truck: !truckInWhen });
  const text = [where, s.notes?.trim()].filter(Boolean).join(" · ");
  if (!text) return undefined;
  const directions = directionsHref(s);
  return (
    <span className="inline-flex max-w-full min-w-0 items-center gap-1.5 align-bottom">
      {where ? <MapPin className="size-3 shrink-0" aria-hidden="true" /> : null}
      <span className="truncate">{text}</span>
      {directions ? (
        <a href={directions} target="_blank" rel="noopener noreferrer" data-no-open className="shrink-0 text-link hover:underline">
          Directions
        </a>
      ) : null}
    </span>
  );
}
