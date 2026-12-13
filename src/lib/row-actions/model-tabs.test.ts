import { describe, expect, it } from "vitest";

import { buildModelAssetActions, buildModelAssetBulkActions, buildModelCheckActions, buildModelCheckBulkActions, buildModelFileActions } from "./model-tabs";

const ctx = { onOpen: () => {}, onEdit: () => {}, onOpenJob: () => {}, onMove: () => {}, onScheduleService: () => {}, onPrintLabel: () => {}, onForceReturn: () => {}, onRetire: () => {}, onReinstate: () => {} };
const spec = (status: string, hasJob = false) => buildModelAssetActions({ kind: "serialized", tag: "A1", status, hasJob }, ctx);
const keys = (status: string, hasJob = false) => spec(status, hasJob).items.map((i) => i.key);

describe("model asset row menu", () => {
  it("an available unit: Retire is last, red and confirmed; there is no Delete", () => {
    expect(keys("AVAILABLE")).toEqual(["open", "edit", "move", "schedule", "print", "retire"]);
    const retire = spec("AVAILABLE").items.at(-1)!;
    expect(retire.danger).toBe(true);
    expect(retire.confirm).toBeTruthy();
    expect(keys("AVAILABLE")).not.toContain("delete");
  });
  it("a unit that is out offers Job and Force return but not Retire", () => {
    expect(keys("CHECKED_OUT", true)).toEqual(["open", "edit", "job", "move", "schedule", "print", "force"]);
  });
  it("a retired unit offers Reinstate, not Retire", () => {
    expect(keys("RETIRED")).toContain("reinstate");
    expect(keys("RETIRED")).not.toContain("retire");
  });
  it("a bulk-stock row has no Move or Schedule service", () => {
    const k = buildModelAssetActions({ kind: "bulk", tag: "B1", status: "ACTIVE", hasJob: false }, ctx).items.map((i) => i.key);
    expect(k).toEqual(["open", "edit", "print", "retire"]);
  });
  it("Mark found… only on bulk stock with something missing", () => {
    const withFound = { ...ctx, onMarkFound: () => {} };
    const k = (missing: number, kind: "bulk" | "serialized" = "bulk") =>
      buildModelAssetActions({ kind, tag: "B1", status: "ACTIVE", hasJob: false, missing }, withFound).items.map((i) => i.key);
    expect(k(2)).toEqual(["open", "edit", "print", "found", "retire"]);
    expect(k(0)).not.toContain("found");
    expect(k(2, "serialized")).not.toContain("found");
  });
  it("Mark repaired… only on bulk stock with something damaged", () => {
    const withRepaired = { ...ctx, onMarkFound: () => {}, onMarkRepaired: () => {} };
    const k = (damaged: number, missing = 0) =>
      buildModelAssetActions({ kind: "bulk", tag: "B1", status: "ACTIVE", hasJob: false, missing, damaged }, withRepaired).items.map((i) => i.key);
    expect(k(1)).toEqual(["open", "edit", "print", "repaired", "retire"]);
    expect(k(1, 1)).toEqual(["open", "edit", "print", "found", "repaired", "retire"]);
    expect(k(0)).not.toContain("repaired");
  });
});

describe("model asset bulk bar", () => {
  const labels = (n: number) =>
    buildModelAssetBulkActions({ onEdit: () => {}, onMove: () => {}, onScheduleService: () => {}, onPrintLabels: () => {}, onForceReturn: () => {}, forceReturnCount: n, onRetire: () => {} }).map((a) => a.label(3));
  it("labels carry the count; Force return only when a unit is out", () => {
    expect(labels(0)).toEqual(["Edit 3…", "Move 3…", "Schedule service 3", "Print labels 3", "Retire 3"]);
    expect(labels(2)).toContain("Force return 2");
  });
});

describe("model file and check menus", () => {
  const photo = (c: Partial<Parameters<typeof buildModelFileActions>[0]>) =>
    buildModelFileActions({ kind: "photo", name: "a.jpg", onOpen: () => {}, onSetPrimary: () => {}, onMoveEarlier: () => {}, onMoveLater: () => {}, onRemove: () => {}, ...c }).items.map((i) => i.key);
  it("a photo offers primary and ordering only where they apply; Remove is last", () => {
    expect(photo({ primary: true, isFirst: true })).toEqual(["open", "later", "remove"]);
    expect(photo({})).toEqual(["open", "primary", "earlier", "later", "remove"]);
  });
  it("a document has no primary or ordering", () => {
    expect(photo({ kind: "document" })).toEqual(["open", "remove"]);
  });
  it("a check hides the move that goes off the end", () => {
    const k = (isFirst: boolean, isLast: boolean) => buildModelCheckActions({ label: "x", isFirst, isLast, onMoveUp: () => {}, onMoveDown: () => {}, onRemove: () => {} }).items.map((i) => i.key);
    expect(k(true, false)).toEqual(["down", "remove"]);
    expect(k(false, true)).toEqual(["up", "remove"]);
  });
  it("a kit's check row and bulk Remove name the kit, a model's name the model", () => {
    const confirmOf = (owner?: "model" | "kit") => buildModelCheckActions({ label: "Visual", owner, isFirst: true, isLast: true, onRemove: () => {} }).items[0].confirm;
    expect(confirmOf("kit")?.title).toBe("Remove “Visual” from this kit?");
    expect(confirmOf("kit")?.body).toContain("this kit's checklist");
    expect(confirmOf()?.title).toBe("Remove “Visual” from this model?");
    expect(buildModelCheckBulkActions(() => {}, "kit")[0].confirm?.body).toContain("this kit's checklist");
    expect(buildModelCheckBulkActions()).toEqual([]);
  });
});
