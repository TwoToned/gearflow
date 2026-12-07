import { describe, expect, it } from "vitest";
import { quoteStateWords } from "../quote-card";

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 8, 2);

function sent(validUntil: number) {
  return {
    live: { version: 2, sentAt: Date.UTC(2026, 11, 4, 2), validUntil, snapshotId: null },
    status: "SENT",
    revision: 2,
    acceptedAt: null,
    acceptanceRef: null,
  } as Parameters<typeof quoteStateWords>[0];
}

describe("quoteStateWords", () => {
  it("prints day and month only, never the year twice", () => {
    const words = quoteStateWords(sent(NOW + 3 * DAY), NOW);
    expect(words).toMatch(/^v2 sent \S+ \S+ · valid until \S+ \S+$/);
    expect(words).not.toMatch(/2026/);
  });

  it("says it expires today on the last day", () => {
    expect(quoteStateWords(sent(NOW + DAY / 2), NOW)).toMatch(/ · expires today$/);
  });
});
