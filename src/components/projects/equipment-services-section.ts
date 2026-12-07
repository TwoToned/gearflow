import { ExternalLink } from "lucide-react";

import type { LineRowListSection } from "@/components/ui/line-row";
import { SERVICE_TYPE_LABELS } from "@/lib/constants/services";
import type { LineRowData } from "@/lib/primitives/types";

/**
 * The `Services on documents` section (spec §7.1, prototype `renderServicesRows`): the billable
 * services pinned at the bottom of the table so the tab's total matches the quote. Read-only here
 * (services are edited on Logistics); no cost or pay figure is ever shown. Pure.
 */

const SERVICES_SECTION_ID = "services";

/** A service is billable once it has an actual charge: the same test the quote and the finance lines use (R-3.1). */
export interface ServiceSource {
  id: string;
  title: string;
  type?: string | null;
  status: string;
  lineTotal: number | null;
}

export function billableServices<T extends Pick<ServiceSource, "status" | "lineTotal">>(services: T[] | undefined): T[] {
  return (services ?? []).filter((s) => s.status !== "CANCELLED" && Number(s.lineTotal) > 0);
}

export interface ServicesCtx {
  collapsed: boolean;
  onCollapsedChange: (collapsed: boolean) => void;
  /** `↗`: opens the Logistics tab. */
  onOpenLogistics: () => void;
}

function serviceRow(s: ServiceSource): LineRowData {
  const typeLabel = SERVICE_TYPE_LABELS[s.type as keyof typeof SERVICE_TYPE_LABELS] ?? s.type ?? undefined;
  return {
    id: `service-${s.id}`,
    kind: "service",
    title: s.title,
    // Every row here is a service (the head says so): the sub-line names its type, unless the title already is it
    // (`Labour`, never `Labour · Service · Labour` in tag type).
    subtitle: typeLabel && typeLabel.toLowerCase() !== s.title.trim().toLowerCase() ? typeLabel : undefined,
    facts: { total: { kind: "money", amount: Number(s.lineTotal) } },
    selectable: false,
  };
}

/** `null` when no service is billable (no empty section). */
export function buildServicesSection(services: ServiceSource[] | undefined, c: ServicesCtx): LineRowListSection | null {
  const billable = billableServices(services);
  if (billable.length === 0) return null;
  return {
    section: {
      id: SERVICES_SECTION_ID,
      title: "Services on documents",
      count: billable.length,
      subtitle: "edited on Logistics",
      // Derived from the rows beneath it, never stored.
      amount: billable.reduce((sum, s) => sum + Number(s.lineTotal), 0),
      menu: { items: [{ key: "open-logistics", label: "Open Logistics", group: "edit", icon: ExternalLink, onSelect: c.onOpenLogistics }] },
    },
    rows: billable.map(serviceRow),
    collapsed: c.collapsed,
    onCollapsedChange: c.onCollapsedChange,
  };
}
