import { MessageSquarePlus, Settings, ShieldCheck } from "lucide-react";

import type { ActionItem, ActionMenuSpec } from "@/lib/primitives/types";

/**
 * Mira's header ⋯ (shell prototype `miramenu`): New chat, Mira settings, and the org's write
 * access. The write-access item is the EXISTING `miraOrgSettings.writeAccessEnabled` and is
 * present only for a caller who may update org settings (`canManage`); flipping it revokes every
 * member's cached Mira key, so it is a confirmed verb. Mira settings is present only for a caller
 * who may open it. Absent, never disabled.
 */
export interface MiraMenuCtx {
  hasMessages: boolean;
  canSettings: boolean;
  canManage: boolean;
  writeAccessEnabled: boolean;
  newChat: () => void;
  openSettings: () => void;
  setWriteAccess: (enabled: boolean) => void | Promise<void>;
}

export function buildMiraMenuActions(ctx: MiraMenuCtx): ActionMenuSpec {
  const items: ActionItem[] = [];
  if (ctx.hasMessages) items.push({ key: "new-chat", label: "New chat", group: "edit", icon: MessageSquarePlus, onSelect: ctx.newChat });
  if (ctx.canSettings) items.push({ key: "mira-settings", label: "Mira settings", group: "organise", icon: Settings, onSelect: ctx.openSettings });
  if (ctx.canManage) {
    const next = !ctx.writeAccessEnabled;
    items.push({
      key: "write-access",
      label: next ? "Turn write access on…" : "Turn write access off…",
      group: "organise",
      icon: ShieldCheck,
      onSelect: () => ctx.setWriteAccess(next),
      confirm: next
        ? {
            title: "Let Mira make changes?",
            body: "Mira will be able to propose changes for every member. Each high-risk one still needs a click on its Confirm card, and Mira can never approve it herself. This is an org setting: every member's cached Mira key is revoked and re-created.",
            confirmLabel: "Turn on",
          }
        : {
            title: "Make Mira read-only?",
            body: "Mira can still look things up but will not change anything. This is an org setting: every member's cached Mira key is revoked and re-created, and any change she has already proposed can no longer be confirmed.",
            confirmLabel: "Turn off",
          },
    });
  }
  return { items };
}
