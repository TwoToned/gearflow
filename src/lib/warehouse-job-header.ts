import { ExternalLink, FileText, Printer, Volume2 } from "lucide-react";

import type { DetailHeaderProps } from "@/components/ui/detail-header";
import type { ActionItem, ActionMenuSpec } from "@/lib/primitives/types";
import { getStatusIntent } from "@/lib/status-colors";

/** The header's truck line from the job's earliest outbound service: `Truck 11 Nov 06:30 · Van 2`, `Client collects 11 Nov`. */
export function truckLine(
  out: { kind: "truck" | "client"; date: number | null; time: string | null; vehicle: string | null } | null | undefined,
  formatDay: (ms: number) => string,
): string | undefined {
  if (!out) return undefined;
  const when = [out.date != null ? formatDay(out.date) : null, out.time].filter(Boolean).join(" ");
  const head = [out.kind === "client" ? "Client collects" : "Truck", when].filter(Boolean).join(" ");
  return [head, out.vehicle].filter(Boolean).join(" · ");
}

/** What the warehouse header needs; the page computes the strings. */
export interface WarehouseHeaderInput {
  name: string;
  status: string;
  statusLabel: string;
  loadsOut?: string;
  truck?: string;
  packing?: string[];
  /** The job number (`#2341`), printed before the title. */
  number?: string;
  openDocument: (type: "pull-slip" | "packing-list" | "delivery-docket" | "return-sheet" | "container-label") => void;
  /** ⋯ `Equipment tab ↗`; omitted = absent. */
  onOpenEquipment?: () => void;
  /** ⋯ `Only what needs me` (the toolbar chip's filter, one state); omitted = absent. */
  needs?: { on: boolean; toggle: () => void };
  /** ⋯ `Check only`: the dock's no-write scan mode (one state with the dock's chip); omitted = absent (no dock on this stage). */
  checkOnly?: { on: boolean; toggle: () => void };
  /** Opens the pull-sheet dialog (spec §9c.5); omitted = absent. */
  openPullSheet?: () => void;
  hasContainers: boolean;
  onViewProject: () => void;
  feedback: { enabled: boolean; toggle: () => void };
  /** Admin overrides (ignore item state): each confirms before it runs. Omitted = absent. */
  overrides?: Array<{ key: string; label: string; title: string; body: string; run: () => void | Promise<void> }>;
}

const doc = (key: string, label: string, run: () => void): ActionItem => ({ key, label, group: "documents", icon: FileText, onSelect: run });

/**
 * Header props for the warehouse variant of `DetailHeader` (spec §5.9, §9.2):
 * title · status word · packer facts · `Documents ▾` · ⋯ (view job, scan sound,
 * admin overrides). Everything else lives on the card, not here.
 */
export function warehouseHeaderProps(i: WarehouseHeaderInput): DetailHeaderProps {
  const documents: ActionMenuSpec = {
    items: [
      ...(i.openPullSheet ? [doc("pull-sheet", "Pull sheet", i.openPullSheet)] : []),
      doc("pull-slip", "Pull slip", () => i.openDocument("pull-slip")),
      doc("packing-list", "Packing list", () => i.openDocument("packing-list")),
      doc("delivery-docket", "Delivery docket", () => i.openDocument("delivery-docket")),
      doc("return-sheet", "Return sheet", () => i.openDocument("return-sheet")),
      ...(i.hasContainers ? [doc("container-label", "Case labels", () => i.openDocument("container-label"))] : []),
    ],
  };
  const menu: ActionMenuSpec = {
    items: [
      { key: "view-job", label: "Job overview ↗", group: "organise", icon: ExternalLink, onSelect: i.onViewProject },
      ...(i.onOpenEquipment ? [{ key: "equipment", label: "Equipment tab ↗", group: "organise" as const, icon: ExternalLink, onSelect: i.onOpenEquipment }] : []),
      ...(i.needs ? [{ key: "needs-me", label: i.needs.on ? "Show everything" : "Only what needs me", group: "organise" as const, onSelect: i.needs.toggle }] : []),
      // The dock draws no mode words (J15); `Check only` (resolve a tag, write nothing) is switched here and worn as a chip.
      ...(i.checkOnly ? [{ key: "check-only", label: i.checkOnly.on ? "Scan to prep again" : "Check only (scans change nothing)", group: "organise" as const, onSelect: i.checkOnly.toggle }] : []),
      { key: "print", label: "Print pull slip", group: "documents", icon: Printer, onSelect: () => i.openDocument("pull-slip") },
      { key: "scan-sound", label: i.feedback.enabled ? "Scan sound: on" : "Scan sound: off", group: "reporting", icon: Volume2, onSelect: i.feedback.toggle },
      ...(i.overrides ?? []).map((o): ActionItem => ({
        key: o.key, label: o.label, group: "danger", danger: true, onSelect: o.run,
        confirm: { title: o.title, body: o.body, confirmLabel: o.label },
      })),
    ],
  };
  return {
    variant: "warehouse",
    title: i.name,
    number: i.number,
    back: { href: "/warehouse", label: "the floor" },
    link: { label: "View project", onSelect: i.onViewProject },
    status: { label: i.statusLabel, intent: getStatusIntent("project", i.status) },
    packerFacts: { loadsOut: i.loadsOut, truck: i.truck, packing: i.packing },
    documents,
    menu,
  };
}
