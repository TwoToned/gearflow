import { describe, it, expect, vi } from "vitest";

import { buildModelActions, buildModelBulkActions, buildModelPageActions, type ModelPageCtx } from "./model";
import { modelLabels } from "../model-labels";

const all: ModelPageCtx = { onEdit: () => {}, onDuplicate: () => {}, onPrintLabels: () => {}, onArchive: () => {}, onRestore: () => {} };
const keys = (isActive: boolean | undefined, ctx: ModelPageCtx = all, labelCount = 3) => buildModelPageActions({ name: "Aura", isActive, labelCount }, ctx).items.map((i) => i.key);

describe("buildModelPageActions", () => {
  it("an active model offers Archive (last, red, confirmed) and never Restore", () => {
    expect(keys(true)).toEqual(["edit", "duplicate", "print-labels", "archive"]);
    const archive = buildModelPageActions({ name: "Aura", isActive: true, labelCount: 1 }, all).items.at(-1)!;
    expect(archive.danger).toBe(true);
    expect(archive.confirm?.confirmLabel).toBe("Archive model");
  });

  it("an archived model offers Restore (reachable) and no Archive", () => {
    expect(keys(false)).toEqual(["edit", "duplicate", "print-labels", "restore"]);
  });

  it("a verb without its handler is absent, and Print labels is absent with nothing to print", () => {
    expect(keys(true, { ...all, onEdit: undefined, onArchive: undefined, onDuplicate: undefined }, 0)).toEqual([]);
  });
});

describe("modelLabels", () => {
  it("lists live serialised units and bulk tags in tag order, leaving retired and inactive out", () => {
    const labels = modelLabels(
      "Aura",
      [{ assetTag: "AURA-10" }, { assetTag: "AURA-2", customName: "Spare" }, { assetTag: "AURA-3", status: "RETIRED" }, { assetTag: "AURA-4", isActive: false }],
      [{ assetTag: "AURA-B1", totalQuantity: 6 }],
    );
    expect(labels.map((l) => l.tag)).toEqual(["AURA-2", "AURA-10", "AURA-B1"]);
    expect(labels[0].caption).toBe("Spare");
    expect(labels[2]).toMatchObject({ kind: "bulk", caption: "Aura · bulk × 6" });
  });
});

describe("buildModelActions (list row)", () => {
  const ctx = { onOpen: vi.fn(), onEdit: vi.fn(), onEditRates: vi.fn(), onAssignChecks: vi.fn(), onDuplicate: vi.fn(), onArchive: vi.fn(), onRestore: vi.fn() };
  const k = (isActive?: boolean) => buildModelActions(ctx, { name: "Aura", isActive }).items.map((i) => i.key);

  it("an active model: Open, Edit, rates, checks, Duplicate, then Archive last (red, confirmed)", () => {
    expect(k(true)).toEqual(["open", "edit", "edit-rates", "assign-checks", "duplicate", "archive"]);
    const archive = buildModelActions(ctx, { name: "Aura", isActive: true }).items.at(-1)!;
    expect(archive.danger).toBe(true);
    expect(archive.confirm).toBeDefined();
  });

  it("an archived model offers Restore instead, and nothing that prices or checks it", () => {
    expect(k(false)).toEqual(["open", "edit", "duplicate", "restore"]);
  });

  it("an omitted handler is absent, not disabled", () => {
    expect(buildModelActions({ onOpen: vi.fn() }).items.map((i) => i.key)).toEqual(["open"]);
  });
});

describe("buildModelBulkActions", () => {
  it("Edit rates, Assign checks, then Archive last (red, confirmed); an omitted handler is absent", () => {
    const actions = buildModelBulkActions({ onEditRates: vi.fn(), onAssignChecks: vi.fn(), onArchive: vi.fn() });
    expect(actions.map((a) => a.key)).toEqual(["edit-rates", "assign-checks", "archive"]);
    const archive = actions.at(-1)!;
    expect(archive.danger).toBe(true);
    expect(archive.confirm?.confirmLabel).toBe("Archive models");
    expect(archive.label(3)).toBe("Archive 3");
    expect(buildModelBulkActions({}).length).toBe(0);
  });
});
