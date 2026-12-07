// @vitest-environment jsdom
import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, act } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { getFunctionName } from "convex/server";

import { useEquipmentTextLines } from "./use-equipment-text-lines";
import type { CategoryData, LineItemData } from "./equipment-row-types";

/**
 * The text line / subtitle dialog and writes (FEATUREDOCS/10 "Equipment tab: text lines and category subtitles"):
 * each opens the ONE dialog, sends the ONE write with a fresh auditId, and hands that write's ids-only Undo to the toast.
 */

const calls = vi.hoisted(() => ({ byName: new Map<string, ReturnType<typeof vi.fn>>() }));
const announced = vi.hoisted(() => ({ list: [] as { title: string; performUndo?: () => Promise<unknown> }[] }));

vi.mock("convex/react", () => ({
  useMutation: (ref: unknown) => {
    const name = getFunctionName(ref as never);
    if (!calls.byName.has(name)) calls.byName.set(name, vi.fn());
    return calls.byName.get(name);
  },
}));
vi.mock("@/lib/auth-client", () => ({ useSession: () => ({ data: { user: { id: "u1", name: "Sam" } } }) }));
vi.mock("@/lib/list-write-toast", () => ({
  announceListWrite: (a: { title: string; performUndo?: () => Promise<unknown> }) => {
    announced.list.push(a);
    return a.performUndo;
  },
}));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

const fn = (name: string) => calls.byName.get(`lineItemTextWrites:${name}`) ?? calls.byName.get(`projectCategoriesWrites:${name}`)!;

const hook = { current: null as ReturnType<typeof useEquipmentTextLines> | null };
function Harness() {
  const h = useEquipmentTextLines({ orgId: "o1", projectId: "p1", invalidate: () => {} });
  React.useEffect(() => {
    hook.current = h;
  });
  return h.overlays;
}
const api = () => hook.current!;

const cat = { id: "c1", name: "Audio", subtitle: "All cabling", sortOrder: 0, groups: [], lineItems: [] } as unknown as CategoryData;
const line = { id: "t1", description: "Stage left", type: "TEXT" } as unknown as LineItemData;

describe("useEquipmentTextLines", () => {
  beforeEach(() => {
    calls.byName.clear();
    announced.list = [];
  });

  it("a subtitle left blank removes it; the toast's Undo is ids only", async () => {
    render(<Harness />);
    fn("setCategorySubtitleNative").mockResolvedValue({ changed: true, auditId: "a1" });
    act(() => api().openSubtitle(cat));
    const input = await screen.findByRole("textbox", { name: "Subtitle" });
    expect((input as HTMLInputElement).value).toBe("All cabling");
    expect(screen.getByText("Edit the subtitle of Audio")).toBeTruthy();
    await userEvent.clear(input);
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(fn("setCategorySubtitleNative")).toHaveBeenCalledWith(expect.objectContaining({ orgId: "o1", id: "c1", subtitle: null, actor: { userId: "u1", userName: "Sam" } }));
    expect(announced.list[0].title).toBe("Subtitle removed from Audio");
    await announced.list[0].performUndo?.();
    expect(fn("undoSetCategorySubtitleNative")).toHaveBeenCalledWith(expect.objectContaining({ id: "c1", auditId: "a1" }));
  });

  it("an add waits for words, lands where it was asked, and its Undo takes the line id + auditId", async () => {
    render(<Harness />);
    fn("addTextLineNative").mockResolvedValue({ id: "x", auditId: "y" });
    act(() => api().openAdd({ categoryId: "c1", groupId: "g1", label: "Audio > Foh rig" }));
    expect(await screen.findByText("Add a text line to Audio > Foh rig")).toBeTruthy();
    const add = screen.getByRole("button", { name: "Add" });
    expect((add as HTMLButtonElement).disabled).toBe(true);
    await userEvent.type(screen.getByRole("textbox", { name: "Text" }), "  Rigged by our crew ");
    await userEvent.click(add);
    const sent = fn("addTextLineNative").mock.calls[0][0];
    expect(sent).toMatchObject({ projectId: "p1", text: "Rigged by our crew", categoryId: "c1", groupId: "g1" });
    await announced.list[0].performUndo?.();
    expect(fn("undoAddTextLineNative")).toHaveBeenCalledWith(expect.objectContaining({ id: sent.id, auditId: sent.auditId }));
  });

  it("an edit that changed nothing offers no Undo; a blank edit is refused before any write", async () => {
    render(<Harness />);
    fn("editTextLineNative").mockResolvedValue({ changed: false, auditId: null });
    await act(async () => {
      expect(await api().editInline(line, "Stage left")).toBe(true);
    });
    expect(announced.list).toHaveLength(0);
    fn("editTextLineNative").mockClear();
    await act(async () => {
      expect(await api().editInline(line, "   ")).toBe(false);
    });
    expect(fn("editTextLineNative")).not.toHaveBeenCalled();
  });
});
