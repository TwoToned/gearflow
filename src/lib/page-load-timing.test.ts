import { describe, it, expect } from "vitest";
import {
  routeTemplate,
  hardLoadKind,
  softNavStart,
  TAP_WINDOW_MS,
  POPSTATE_WINDOW_MS,
} from "./page-load-timing";

describe("routeTemplate", () => {
  it("collapses Convex ids, uuids and numbers to :id", () => {
    expect(routeTemplate("/projects/jd7f3k2a9xq8w1m4n5b6v7c8z9a0s1d2")).toBe("/projects/:id");
    expect(routeTemplate("/assets/550e8400-e29b-41d4-a716-446655440000/edit")).toBe("/assets/:id/edit");
    expect(routeTemplate("/invoices/1042")).toBe("/invoices/:id");
  });

  it("keeps ordinary words and drops query, hash and trailing slash", () => {
    expect(routeTemplate("/settings/billing")).toBe("/settings/billing");
    expect(routeTemplate("/warehouse/?tab=out#top")).toBe("/warehouse");
    expect(routeTemplate("/")).toBe("/");
  });

  it("leaves long words without digits alone", () => {
    expect(routeTemplate("/settings/notificationpreferences")).toBe("/settings/notificationpreferences");
  });
});

describe("hardLoadKind", () => {
  it("maps Navigation Timing types", () => {
    expect(hardLoadKind("navigate")).toBe("hard");
    expect(hardLoadKind(undefined)).toBe("hard");
    expect(hardLoadKind("reload")).toBe("reload");
    expect(hardLoadKind("back_forward")).toBe("back_forward");
  });
});

describe("softNavStart", () => {
  it("prefers a recent Back/Forward over a tap", () => {
    expect(softNavStart(5000, 4000, 4500)).toEqual({ kind: "back_forward", startedAt: 4500 });
  });

  it("uses the last tap when no recent popstate", () => {
    expect(softNavStart(5000, 4200, 100)).toEqual({ kind: "soft", startedAt: 4200 });
  });

  it("returns null when nothing recent caused the change", () => {
    expect(softNavStart(100_000, 100_000 - TAP_WINDOW_MS - 1, null)).toBeNull();
    expect(softNavStart(100_000, null, 100_000 - POPSTATE_WINDOW_MS - 1)).toBeNull();
    expect(softNavStart(100, null, null)).toBeNull();
  });
});
