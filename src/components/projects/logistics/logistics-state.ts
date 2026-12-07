"use client";

import * as React from "react";

import type { Lane } from "@/lib/logistics-model";
import type { RowExpansion } from "@/components/ui/line-row";
import type { LogisticsView } from "./lane-bar";

/** Every piece of UI state the tab owns (view, lane, day, which dialog is open). State only, no logic. */
export function useLogisticsState() {
  const [view, setView] = React.useState<LogisticsView>("timeline");
  const [lane, setLane] = React.useState<Lane>("all");
  const [day, setDay] = React.useState("");
  // The toolbar search (`Find a service or person`).
  const [q, setQ] = React.useState("");
  const [showCost, setShowCost] = React.useState(false);
  const [editId, setEditId] = React.useState<string | null>(null);
  // Add crew: open with the service it came from, or `serviceId: null` for the whole job.
  const [addCrew, setAddCrew] = React.useState<{ serviceId: string | null } | null>(null);
  const [assignmentId, setAssignmentId] = React.useState<string | null>(null);
  const [offerIds, setOfferIds] = React.useState<string[] | null>(null);
  const [datesOpen, setDatesOpen] = React.useState(false);
  const [cloneOpen, setCloneOpen] = React.useState(false);
  const [callSheetOpen, setCallSheetOpen] = React.useState(false);
  const [messageOpen, setMessageOpen] = React.useState(false);
  const [availOpen, setAvailOpen] = React.useState(false);
  const [messageTarget, setMessageTarget] = React.useState<{ id: string; name: string } | null>(null);
  const [serviceMessage, setServiceMessage] = React.useState<{ id: string; title: string } | null>(null);
  const [bulkDelete, setBulkDelete] = React.useState<"services" | "crew" | null>(null);
  const [orderId, setOrderId] = React.useState<string | null>(null);
  // The Crew view narrowed to crew who have said yes / been asked (set by the date-move toast).
  const [heldOnly, setHeldOnly] = React.useState(false);
  return {
    orderId, setOrderId, heldOnly, setHeldOnly,
    view, setView, lane, setLane, day, setDay, q, setQ, showCost, setShowCost,
    editId, setEditId, addCrew, setAddCrew, assignmentId, setAssignmentId, offerIds, setOfferIds,
    datesOpen, setDatesOpen, cloneOpen, setCloneOpen, callSheetOpen, setCallSheetOpen,
    messageOpen, setMessageOpen, availOpen, setAvailOpen, messageTarget, setMessageTarget,
    bulkDelete, setBulkDelete, serviceMessage, setServiceMessage,
  };
}

export type LogisticsState = ReturnType<typeof useLogisticsState>;

/**
 * Which service rows show their crew: the list's controlled `RowExpansion`, so the page menu's `Expand all` /
 * `Collapse all` are real state (a row's own toggle reports through `onChange` too), not presses on the DOM.
 * Every service starts OPEN (the crew and `+ Add crew` sit under it): the state is the set someone CLOSED, so a
 * service added later opens too.
 */
export function useServiceExpansion(services: readonly { id: string }[]) {
  const [closed, setClosed] = React.useState<ReadonlySet<string>>(() => new Set());
  const open = React.useMemo(() => new Set(services.map((s) => s.id).filter((id) => !closed.has(id))), [services, closed]);
  const expansion: RowExpansion = {
    open,
    onChange: (id, next) =>
      setClosed((prev) => {
        const out = new Set(prev);
        if (next) out.delete(id);
        else out.add(id);
        return out;
      }),
  };
  const expandAll = React.useCallback(() => setClosed(new Set()), []);
  const collapseAll = React.useCallback(() => setClosed(new Set(services.map((s) => s.id))), [services]);
  return { expansion, expandAll: { expandAll, collapseAll } };
}
