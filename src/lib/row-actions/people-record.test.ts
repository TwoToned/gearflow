import { describe, expect, it, vi } from "vitest";

import { buildContactRowActions, buildDownloadBulk, buildPeopleFileActions, buildSubHireRowActions } from "./people-record";

const keys = (spec: { items: { key: string }[] }) => spec.items.map((i) => i.key);

describe("buildContactRowActions", () => {
  it("offers Edit, Make primary, Email, Remove with the red verb last and confirmed", () => {
    const spec = buildContactRowActions({ label: "Sam", email: "s@x.com", onEdit: vi.fn(), onMakePrimary: vi.fn(), onRemove: vi.fn() });
    expect(keys(spec)).toEqual(["edit", "primary", "email", "remove"]);
    const remove = spec.items[3];
    expect(remove.danger).toBe(true);
    expect(remove.confirm?.title).toBe("Remove Sam?");
  });

  it("leaves out a verb that does not apply instead of disabling it", () => {
    expect(keys(buildContactRowActions({ label: "Sam", email: null }))).toEqual([]);
    expect(keys(buildContactRowActions({ label: "Sam", email: "s@x.com", onEdit: vi.fn() }))).toEqual(["edit", "email"]);
  });
});

describe("buildPeopleFileActions", () => {
  it("Open, Download, Remove (confirmed, last); a reader gets no Remove", () => {
    const full = buildPeopleFileActions({ label: "ABN.pdf", onOpen: vi.fn(), onDownload: vi.fn(), onRemove: vi.fn() });
    expect(keys(full)).toEqual(["open", "download", "remove"]);
    expect(full.items[2].confirm?.body).toMatch(/cannot be undone/);
    expect(keys(buildPeopleFileActions({ label: "x", onOpen: vi.fn(), onDownload: vi.fn() }))).toEqual(["open", "download"]);
  });
});

describe("buildSubHireRowActions / buildDownloadBulk", () => {
  it("routes only, absent when there is no target", () => {
    expect(keys(buildSubHireRowActions({ onOpenOrder: vi.fn() }))).toEqual(["order"]);
    expect(keys(buildSubHireRowActions({}))).toEqual([]);
  });

  it("labels the count", () => {
    const [action] = buildDownloadBulk(vi.fn());
    expect(typeof action.label === "function" ? action.label(3) : action.label).toBe("Download 3");
  });
});
