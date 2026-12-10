// @vitest-environment node
import { describe, expect, test } from "vitest";
import { diffSnapshotEntries, type SnapshotEntryLike } from "@/lib/project-snapshot-diff";
import { summarizeDrift } from "@/lib/quote-drift";

const lineEntry = (id: string, data: Record<string, unknown>): SnapshotEntryLike => ({ entityType: "lineItem", entityId: id, data: { id, ...data } });
const k10 = { description: "K10", quantity: 2, unitPrice: 90, lineTotal: 144 };

describe("quote drift counts only what the client's document shows", () => {
  test("an Internal line added after the send, and the raw re-numbering it causes, are no drift", () => {
    const sent = [lineEntry("k10", { ...k10, sortOrder: 1, allocatedRevenue: 144 })];
    const now = [
      lineEntry("k10", { ...k10, sortOrder: 0, allocatedRevenue: 140.5, allocationBasis: "WEIGHTED" }),
      lineEntry("stand", { description: "K&M stand", quantity: 2, unitPrice: 0, internal: true, sortOrder: 1 }),
    ];
    expect(summarizeDrift(diffSnapshotEntries(sent, now)).hasDrift).toBe(false);
  });

  test("a line inside an Internal group is no drift either (the verdict is inherited)", () => {
    const now: SnapshotEntryLike[] = [
      { entityType: "group", entityId: "g", data: { id: "g", title: "Spares", internal: true } },
      lineEntry("spare", { description: "Spare mic", groupId: "g" }),
    ];
    expect(diffSnapshotEntries([], now)).toEqual([]);
  });

  test("a quoted line that became Internal leaves the document, so it IS a change", () => {
    const sent = [lineEntry("k10", k10)];
    const now = [lineEntry("k10", { ...k10, internal: true })];
    expect(summarizeDrift(diffSnapshotEntries(sent, now)).linesChanged).toBe(1);
  });

  test("a real price change still counts", () => {
    const rows = diffSnapshotEntries([lineEntry("k10", k10)], [lineEntry("k10", { ...k10, unitPrice: 95 })]);
    expect(rows).toMatchObject([{ status: "changed", beforePrice: 90, afterPrice: 95 }]);
  });
});
