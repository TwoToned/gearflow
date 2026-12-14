import { describe, expect, it } from "vitest";
import { sameScanTag, scanTagForms } from "./upcTagForms";

describe("scanTagForms", () => {
  it("maps UPC-A and its 13-digit GTIN to each other, exact value first", () => {
    expect(scanTagForms("036000291452")).toEqual(["036000291452", "0036000291452"]);
    expect(scanTagForms("0036000291452")).toEqual(["0036000291452", "036000291452"]);
  });

  it("adds the UPC-E form of a zero-suppressible UPC, and expands a UPC-E", () => {
    expect(scanTagForms("0012345000065")).toEqual(["0012345000065", "012345000065", "01234565"]);
    expect(scanTagForms("01234565")).toEqual(["01234565", "012345000065", "0012345000065"]);
  });

  it("covers every UPC-E zero-suppression rule both ways", () => {
    // d6 0-2, 3, 4 and 5-9 — each compresses and expands back to the same UPC-A.
    for (const [e, a] of [["04252614", "042100005264"], ["01234531", "012300000451"], ["01234543", "012340000053"], ["01234558", "012345000058"]] as const) {
      expect(scanTagForms(e)).toContain(a);
      expect(scanTagForms(a)).toContain(e);
    }
  });

  it("leaves anything that is not a valid UPC alone", () => {
    expect(scanTagForms("SK-0001")).toEqual(["SK-0001"]);
    expect(scanTagForms("036000291453")).toEqual(["036000291453"]); // bad check digit
    expect(scanTagForms("4006381333931")).toEqual(["4006381333931"]); // EAN-13 not starting 0: no UPC form
    expect(scanTagForms("12345678901")).toEqual(["12345678901"]);
  });
});

describe("sameScanTag", () => {
  it("matches exact (any case) and the other UPC spellings", () => {
    expect(sameScanTag("sk-1", "SK-1")).toBe(true);
    expect(sameScanTag("0036000291452", "036000291452")).toBe(true);
    expect(sameScanTag("0012345000065", "01234565")).toBe(true);
    expect(sameScanTag("0036000291452", "036000291453")).toBe(false);
  });
});
