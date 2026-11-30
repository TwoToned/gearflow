import { describe, it, expect } from "vitest";
import { closeOutNotice, closeOutReported, closeOutTiles } from "./warehouse-close-out";

describe("close-out stage model", () => {
  it("tiles follow the stage strip's words and counts", () => {
    expect(closeOutTiles({ pick: 1, prepped: 2, out: 3, returned: 4, deprepped: 5 }).map((t) => `${t.label} ${t.count}`))
      .toEqual(["To pick 1", "Prepped 2", "Out 3", "Returned 4", "De-prepped 5"]);
  });
  it("the notice names what is open, or says everything is back", () => {
    expect(closeOutNotice(0)).toEqual({ open: false, head: "Everything is back on the shelf." });
    expect(closeOutNotice(1).head).toBe("1 item still open.");
    expect(closeOutNotice(3)).toMatchObject({ open: true, head: "3 items still open." });
  });
  it("reported rows keep damaged and missing only, missing first", () => {
    const rows = closeOutReported([
      { lineItemId: "a", modelName: "Par", assetTag: "P1", returnCondition: "DAMAGED" },
      { lineItemId: "b", modelName: "Batt", assetTag: null, returnCondition: "MISSING" },
      { lineItemId: "c", modelName: "Cable", assetTag: null, returnCondition: "GOOD" },
      { lineItemId: "d", modelName: "Gaff", assetTag: null, returnCondition: null },
    ]);
    expect(rows.map((r) => `${r.name} ${r.word}`)).toEqual(["Batt Missing", "Par Damaged"]);
  });
});
