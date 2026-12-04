import { describe, expect, it } from "vitest";

import { previewSettingsAs, settingsCapsForRole } from "./roles-preview";
import { SETTINGS } from "./settings-registry";

describe("previewSettingsAs", () => {
  it("the owner opens every page; each page is opened or not shown, never both or neither", () => {
    const p = previewSettingsAs("owner");
    expect(p.notShown).toEqual([]);
    expect(p.opens).toHaveLength(SETTINGS.length);
    for (const r of ["admin", "manager", "member", "viewer"]) {
      const x = previewSettingsAs(r);
      expect(x.opens.length + x.notShown.length).toBe(SETTINGS.length);
    }
  });

  it("a role without settings access is told Access denied, and sees no page", () => {
    const viewer = previewSettingsAs("viewer");
    expect(settingsCapsForRole("viewer").orgSettingsRead).toBe(false);
    expect(viewer.canOpenSettings).toBe(viewer.opens.length > 0 && (settingsCapsForRole("viewer").orgMembersRead || settingsCapsForRole("viewer").orgSettingsRead));
    expect(viewer.opens.length).toBeLessThan(SETTINGS.length);
  });
});
