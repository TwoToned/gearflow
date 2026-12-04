import { Link2 } from "lucide-react";

import type { ActionItem, ActionMenuSpec } from "@/lib/primitives/types";

/**
 * The ⋯ on a Home job row (§6c.2). On the floor: Open on the floor, Open job,
 * Copy link. Under Upcoming: Open job, Jobs · Booked, Copy link. Every item is a
 * navigation or a copy, so there is nothing to Undo.
 */
export interface HomeJobRowCtx {
  kind: "floor" | "upcoming";
  /** `warehouse:read` (the floor page is gated); absent otherwise. */
  onOpenFloor?: () => void;
  onOpenJob: () => void;
  onOpenBooked?: () => void;
  copyLink: () => void;
}

export function buildHomeJobRowActions(ctx: HomeJobRowCtx): ActionMenuSpec {
  const items: ActionItem[] = [];
  if (ctx.kind === "floor" && ctx.onOpenFloor) items.push({ key: "open-floor", label: "Open on the floor", group: "edit", onSelect: ctx.onOpenFloor });
  items.push({ key: "open-job", label: "Open job", group: "edit", onSelect: ctx.onOpenJob });
  if (ctx.kind === "upcoming" && ctx.onOpenBooked) items.push({ key: "open-booked", label: "Jobs · Booked", group: "edit", onSelect: ctx.onOpenBooked });
  items.push({ key: "copy-link", label: "Copy link", group: "organise", icon: Link2, onSelect: ctx.copyLink });
  return { items };
}
