// @vitest-environment jsdom
//
// The wizard's What step uses the Equipment tab's own pieces: the row ⋯ comes from
// buildGearLineActions (a handler a draft lacks is ABSENT, so no dead Edit / Move
// items), flags come from equipmentRowModel, and the bulk bar from BulkBar.
import React from "react";
import { describe, it, expect, vi, beforeAll } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

beforeAll(() => {
  Element.prototype.scrollIntoView ??= () => {};
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.releasePointerCapture ??= () => {};
  window.matchMedia ??= ((q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false })) as unknown as typeof window.matchMedia;
});

const removeGroup = vi.fn(async () => {});
const removeMany = vi.fn(async (ids: string[]) => ({ removed: ids.length, skipped: 0 }));
vi.mock("@/hooks/use-line-item-writes", () => ({
  useLineItemWrites: () => ({ enabled: true, removeMany, update: vi.fn() }),
  updateLineItemFromPayload: vi.fn(),
}));
vi.mock("@/hooks/use-mobile", () => ({ useIsMobile: () => false }));
vi.mock("@/hooks/use-project-groups-writes", () => ({ useProjectGroupWrites: () => ({ remove: removeGroup, create: vi.fn() }) }));
vi.mock("../new-job/use-wizard-groups", () => ({ useWizardGroups: () => ({ templates: [], add: vi.fn() }) }));
vi.mock("@/lib/use-permissions", () => ({ useCanDo: () => true }));
vi.mock("@/components/schedule/sub-hire-short-dialog", () => ({
  SubHireShortDialog: ({ models }: { models: { name: string; qty: number }[] | null }) => (models ? <div data-testid="cover">{models.map((m) => `${m.name} short ${m.qty}`).join(", ")}</div> : null),
}));
vi.mock("@/components/projects/equipment-add-bar", () => ({ EquipmentAddBar: () => <div data-testid="add-bar" /> }));

import { StepWhat } from "../new-job/step-what";

const line = (id: string, description: string, over: Record<string, unknown> = {}) => ({
  id, description, quantity: 2, unitPrice: 500, lineTotal: 1000, modelId: "m1", type: "EQUIPMENT", ...over,
});
const data = (lines: ReturnType<typeof line>[], overbooked = {}, groups: unknown[] = []) =>
  ({ lines, sections: lines.length || groups.length ? [{ id: "cat1", title: "Audio", lines, groups }] : [], overbooked, total: 0, isLoading: false, categories: [] }) as unknown as Parameters<typeof StepWhat>[0]["data"];

describe("StepWhat", () => {
  it("shows the add bar, the Equipment rows' flags, and a ⋯ with only what a draft can do", async () => {
    const user = userEvent.setup();
    render(<StepWhat draftId="d1" orgId="org1" data={data([line("l1", "Barco UDX", { unitPrice: null, lineTotal: null }), line("l2", "Shure SM58")], { l2: { overBy: 1, totalStock: 4, effectiveStock: 4 } })} />);
    expect(screen.getByTestId("add-bar")).toBeTruthy();
    expect(screen.getByText("Barco UDX")).toBeTruthy();
    // equipmentRowModel's own flags.
    expect(screen.getAllByText(/short/i).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/unpriced/i).length).toBeGreaterThan(0);

    await user.click(screen.getByRole("button", { name: "Barco UDX actions" }));
    const menu = await screen.findByRole("menu");
    const items = within(menu).getAllByRole("menuitem").map((i) => i.textContent);
    expect(items.join(" ")).toMatch(/Delete/);
    expect(items.join(" ")).not.toMatch(/Edit|Move to|Needs review|Follow up/);
  });

  it("ticking a row shows the bulk bar; its Delete asks first, then removes exactly the ticked lines", async () => {
    const user = userEvent.setup();
    removeMany.mockClear();
    render(<StepWhat draftId="d1" orgId="org1" data={data([line("l1", "Barco UDX"), line("l2", "Shure SM58")])} />);
    await user.click(screen.getByRole("checkbox", { name: /Barco UDX/ }));
    const bar = await screen.findByRole("toolbar", { name: "Bulk actions" });
    await user.click(within(bar).getByRole("button", { name: /Delete/ }));
    expect(await screen.findByText("Remove from this job")).toBeTruthy();
    expect(removeMany).not.toHaveBeenCalled();
    await user.type(screen.getByRole("textbox"), "DELETE");
    await user.click(screen.getByRole("button", { name: "Remove 1 line" }));
    await vi.waitFor(() => expect(removeMany).toHaveBeenCalledWith(["l1"]));
  });

  it("groups the lines under their category head, with the totals footer and what it is priced for", () => {
    render(<StepWhat draftId="d1" orgId="org1" data={data([line("l1", "Barco UDX"), line("l2", "Shure SM58")])} days={3} hireTotal={2000} />);
    expect(screen.getByText("Audio")).toBeTruthy();
    expect(screen.getByText(/2 lines · Totals \$2,000 · priced for 3 days/)).toBeTruthy();
  });

  it("shows a group as a nested head over its members, and Ungroup (keep the lines) on it asks first", async () => {
    const user = userEvent.setup();
    const group = { id: "g1", title: "Presenter audio", price: 260, lineItems: [line("l3", "EM4 receiver")] };
    render(<StepWhat draftId="d1" orgId="org1" data={data([], {}, [group])} />);
    expect(screen.getByText("Presenter audio")).toBeTruthy();
    expect(screen.getByText("EM4 receiver")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: /Presenter audio actions/ }));
    await user.click(await screen.findByRole("menuitem", { name: /Ungroup/ }));
    expect(removeGroup).not.toHaveBeenCalled();
    await user.type(await screen.findByRole("textbox"), "DELETE");
    await user.click(screen.getByRole("button", { name: "Delete group" }));
    await vi.waitFor(() => expect(removeGroup).toHaveBeenCalledWith("g1"));
  });

  it("ticking a short line offers Sub-hire n short, which opens the batch cover for that model", async () => {
    const user = userEvent.setup();
    render(<StepWhat draftId="d1" orgId="org1" data={data([line("l1", "Barco UDX"), line("l2", "Shure SM58")], { l2: { overBy: 1, totalStock: 4, effectiveStock: 4 } })} draftName="Gala" draftNumber="#2360" />);
    await user.click(screen.getByRole("checkbox", { name: /Shure SM58/ }));
    const bar = await screen.findByRole("toolbar", { name: "Bulk actions" });
    await user.click(within(bar).getByRole("button", { name: "Sub-hire 1 short" }));
    expect(await screen.findByTestId("cover")).toBeTruthy();
  });

  it("without a draft it says what to do first", () => {
    render(<StepWhat draftId={undefined} orgId="org1" data={data([])} />);
    expect(screen.getByText(/Name the job on the first step/)).toBeTruthy();
  });
});
