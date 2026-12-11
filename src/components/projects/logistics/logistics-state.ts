"use client";

import * as React from "react";

import type { Lane } from "@/lib/logistics-model";
import type { RowExpansion } from "@/components/ui/line-row";

/** The two views: the day cards, or every crew call on the job in one list. */
export type LogisticsView = "days" | "people";

/** Every piece of UI state the tab owns (view, lane, search, which dialog is open). State only, no logic. */
export function useLogisticsState() {
  const [view, setView] = React.useState<LogisticsView>("days");
  const [lane, setLane] = React.useState<Lane>("all");
  // The search (`Find…` in ⋯ reveals it).
  const [q, setQ] = React.useState("");
  const [findOpen, setFindOpen] = React.useState(false);
  const [showCost, setShowCost] = React.useState(false);
  const [editId, setEditId] = React.useState<string | null>(null);
  // Add crew: open with the service it came from, or `serviceId: null` for the whole job.
  const [addCrew, setAddCrew] = React.useState<{ serviceId: string | null } | null>(null);
  const [assignmentId, setAssignmentId] = React.useState<string | null>(null);
  const [offerIds, setOfferIds] = React.useState<string[] | null>(null);
  const [datesOpen, setDatesOpen] = React.useState(false);
  const [contactOpen, setContactOpen] = React.useState(false);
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
    view, setView, lane, setLane, q, setQ, findOpen, setFindOpen, showCost, setShowCost,
    editId, setEditId, addCrew, setAddCrew, assignmentId, setAssignmentId, offerIds, setOfferIds,
    datesOpen, setDatesOpen, contactOpen, setContactOpen, cloneOpen, setCloneOpen, callSheetOpen, setCallSheetOpen,
    messageOpen, setMessageOpen, availOpen, setAvailOpen, messageTarget, setMessageTarget,
    bulkDelete, setBulkDelete, serviceMessage, setServiceMessage,
  };
}

export type LogisticsState = ReturnType<typeof useLogisticsState>;

/**
 * Which services show their crew panel: a controlled `RowExpansion`, so the page menu's `Expand all` /
 * `Collapse all` are real state, not presses on the DOM. Every service starts FOLDED (the day card reads
 * one line per service; the people cell opens it): the state is the set someone OPENED.
 */
export function useServiceExpansion(services: readonly { id: string }[]) {
  const [opened, setOpened] = React.useState<ReadonlySet<string>>(() => new Set());
  const expansion: Required<Pick<RowExpansion, "open" | "onChange">> = {
    open: opened,
    onChange: (id, next) =>
      setOpened((prev) => {
        const out = new Set(prev);
        if (next) out.add(id);
        else out.delete(id);
        return out;
      }),
  };
  const expandAll = React.useCallback(() => setOpened(new Set(services.map((s) => s.id))), [services]);
  const collapseAll = React.useCallback(() => setOpened(new Set()), []);
  return { expansion, expandAll: { expandAll, collapseAll } };
}
