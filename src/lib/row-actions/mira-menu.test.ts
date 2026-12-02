import { describe, expect, it, vi } from "vitest";

import { buildMiraMenuActions, type MiraMenuCtx } from "./mira-menu";

const base = (over: Partial<MiraMenuCtx> = {}): MiraMenuCtx => ({
  hasMessages: true,
  canSettings: true,
  canManage: true,
  writeAccessEnabled: false,
  newChat: vi.fn(),
  openSettings: vi.fn(),
  setWriteAccess: vi.fn(),
  ...over,
});
const keys = (c: MiraMenuCtx) => buildMiraMenuActions(c).items.map((i) => i.key);

describe("buildMiraMenuActions", () => {
  it("an admin sees New chat, Mira settings and the write-access item", () => {
    expect(keys(base())).toEqual(["new-chat", "mira-settings", "write-access"]);
  });

  it("New chat is absent with no conversation; settings and write access are absent without their permissions", () => {
    expect(keys(base({ hasMessages: false, canSettings: false, canManage: false }))).toEqual([]);
    expect(keys(base({ canManage: false }))).toEqual(["new-chat", "mira-settings"]);
  });

  it("the write-access item offers the opposite of the current state, always behind a confirm", () => {
    const off = buildMiraMenuActions(base({ writeAccessEnabled: false })).items.find((i) => i.key === "write-access")!;
    expect(off.label).toBe("Turn write access on…");
    expect(off.confirm?.confirmLabel).toBe("Turn on");
    const setWriteAccess = vi.fn();
    const on = buildMiraMenuActions(base({ writeAccessEnabled: true, setWriteAccess })).items.find((i) => i.key === "write-access")!;
    expect(on.label).toBe("Turn write access off…");
    expect(on.confirm?.confirmLabel).toBe("Turn off");
    on.onSelect();
    expect(setWriteAccess).toHaveBeenCalledWith(false);
  });
});
