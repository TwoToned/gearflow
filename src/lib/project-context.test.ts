import { describe, expect, it } from "vitest";
import { rentalSpanText } from "./project-context";

describe("rentalSpanText", () => {
  it("a one-day hire prints its date once; a longer one the range; none says Not set", () => {
    expect(rentalSpanText("12 Dec 2026", "12 Dec 2026")).toBe("12 Dec 2026");
    expect(rentalSpanText("12 Dec 2026", "14 Dec 2026")).toBe("12 Dec 2026 – 14 Dec 2026");
    expect(rentalSpanText("12 Dec 2026", "")).toBe("12 Dec 2026");
    expect(rentalSpanText("", "")).toBe("Not set");
  });
});
