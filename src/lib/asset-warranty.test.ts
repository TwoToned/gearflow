import { describe, expect, it } from "vitest";
import { formatDate } from "@/lib/formatters";
import { warrantyText } from "./asset-warranty";

const NOW = Date.UTC(2026, 11, 8, 12);
const DAY = 86_400_000;

describe("warrantyText", () => {
  it("reads `to` while the warranty runs, through its last day", () => {
    const ahead = new Date(NOW + 30 * DAY);
    expect(warrantyText(ahead, NOW)).toBe(`to ${formatDate(ahead)}`);
    const today = new Date(NOW - 6 * 60 * 60 * 1000);
    expect(warrantyText(today, NOW)).toBe(`to ${formatDate(today)}`);
  });

  it("reads `expired` once it has ended, never `to` a past date", () => {
    const old = new Date(Date.UTC(2000, 0, 1));
    expect(warrantyText(old, NOW)).toBe(`expired ${formatDate(old)}`);
  });
});
