import { hasPermission } from "@/lib/permissions";
import { hiddenSettings, visibleSettings, type SettingsCaps, type SettingsEntry } from "@/lib/settings-registry";

/**
 * `Preview as role…` (UX Phase 17, D58): what Settings would show a given role. A READ-ONLY computation: the same
 * `hasPermission` the server and Convex call, fed through the registry's own `settingsGateOpen` (via
 * `visibleSettings` / `hiddenSettings`), so there is no second table of who may open what. It changes nothing about
 * the viewer's own access: it only describes another role's.
 *
 * Xero also needs a deployment with a Xero developer app, which is not a role property: the preview counts the role's
 * `invoice:xero_manage` and the page says the Xero row additionally needs the integration to be set up.
 */
export function settingsCapsForRole(role: string): SettingsCaps {
  return {
    orgSettingsRead: hasPermission(role, "orgSettings", "read"),
    orgMembersRead: hasPermission(role, "orgMembers", "read"),
    checkItemRead: hasPermission(role, "checkItem", "read"),
    projectManageLineItems: hasPermission(role, "project", "manage_line_items"),
    xeroManage: hasPermission(role, "invoice", "xero_manage"),
  };
}

export interface RolePreview {
  /** False when the role can open nothing in Settings (the layout shows Access denied). */
  canOpenSettings: boolean;
  opens: SettingsEntry[];
  notShown: SettingsEntry[];
}

export function previewSettingsAs(role: string): RolePreview {
  const caps = settingsCapsForRole(role);
  return {
    canOpenSettings: caps.orgSettingsRead || caps.orgMembersRead,
    opens: visibleSettings(caps),
    notShown: hiddenSettings(caps),
  };
}
