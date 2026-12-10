import { describe, expect, it, vi } from "vitest";
import { buildCategoryListRowActions, buildCategoryRecordActions } from "@/lib/row-actions/category-record";

describe("buildCategoryRecordActions", () => {
  const ctx = { name: "Power", counts: { models: 3, kits: 0, children: 1 }, parentName: "Audio" };

  it("Delete… is red, confirmed, and names what happens to what is inside", () => {
    const spec = buildCategoryRecordActions({ ...ctx, onDelete: vi.fn() });
    expect(spec.items.map((i) => i.key)).toEqual(["delete"]);
    expect(spec.items[0]).toMatchObject({ danger: true, group: "danger" });
    expect(spec.items[0].confirm?.title).toBe("Delete Power?");
    expect(spec.items[0].confirm?.body).toBe("3 models become Uncategorised; 1 subcategory moves up to Audio. You can undo it from the toast.");
  });

  it("is ABSENT (not disabled) for a caller who may not delete", () => {
    expect(buildCategoryRecordActions(ctx).items).toEqual([]);
  });
});

describe("buildCategoryListRowActions (the Categories list's ⋯)", () => {
  const ctx = { name: "Audio", counts: { models: 10, kits: 0, children: 4 }, parentName: null };

  it("a top-level row: Add subcategory…, Edit…, then the record's own Delete… (red, last, same confirm)", () => {
    const spec = buildCategoryListRowActions({ ...ctx, topLevel: true, onAddSubcategory: vi.fn(), onEdit: vi.fn(), onDelete: vi.fn() });
    expect(spec.items.map((i) => i.label)).toEqual(["Add subcategory…", "Edit…", "Delete…"]);
    const del = spec.items.at(-1)!;
    expect(del).toMatchObject({ danger: true, group: "danger" });
    // Never the old dialog's "subcategories will also be removed": they move up, and the toast can undo it.
    expect(del.confirm?.body).toBe("10 models become Uncategorised; 4 subcategories move up to the top level. You can undo it from the toast.");
  });

  it("a subcategory has no Add subcategory…, and a verb the caller may not use is absent", () => {
    expect(buildCategoryListRowActions({ ...ctx, topLevel: false, onAddSubcategory: vi.fn(), onEdit: vi.fn() }).items.map((i) => i.key)).toEqual(["edit"]);
    expect(buildCategoryListRowActions({ ...ctx, topLevel: true }).items).toEqual([]);
  });
});
