import { describe, expect, it, vi } from "vitest";

import { buildJobTypeRowActions } from "./job-type";

const h = { rename: vi.fn(), remove: vi.fn(), restore: vi.fn() };
const keys = (spec: { items: { key: string }[] }) => spec.items.map((i) => i.key);

describe("buildJobTypeRowActions", () => {
  it("a type in the list: Rename… then a red, confirmed Remove… last", () => {
    const spec = buildJobTypeRowActions({ label: "Tour", archived: false, onlyOneLeft: false }, true, h);
    expect(keys(spec)).toEqual(["rename", "remove"]);
    const remove = spec.items[1];
    expect(remove.danger).toBe(true);
    expect(remove.confirm?.body).toMatch(/keep it/);
  });

  it("the last type in the list has no Remove (absent, not disabled)", () => {
    expect(keys(buildJobTypeRowActions({ label: "Tour", archived: false, onlyOneLeft: true }, true, h))).toEqual(["rename"]);
  });

  it("a removed type offers only Restore", () => {
    expect(keys(buildJobTypeRowActions({ label: "Tour", archived: true, onlyOneLeft: false }, true, h))).toEqual(["restore"]);
  });

  it("without orgSettings:update there are no verbs", () => {
    expect(buildJobTypeRowActions({ label: "Tour", archived: false, onlyOneLeft: false }, false, h).items).toEqual([]);
  });
});
