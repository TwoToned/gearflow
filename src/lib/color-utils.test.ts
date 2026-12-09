import { describe, expect, it } from "vitest";
import { generatePrimaryPalette } from "./color-utils";

const lightness = (oklch: string) => Number(/oklch\(([\d.]+)/.exec(oklch)?.[1]);

describe("generatePrimaryPalette", () => {
  it("puts light text on the brand primary in both modes (the default theme's white label)", () => {
    for (const mode of ["light", "dark"] as const) {
      const p = generatePrimaryPalette("#C12229", mode);
      expect(lightness(p["--primary-foreground"])).toBeGreaterThan(0.9);
      expect(lightness(p["--primary"])).toBeLessThan(0.6);
    }
  });
});
