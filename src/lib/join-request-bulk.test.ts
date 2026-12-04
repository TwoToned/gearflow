import { describe, expect, it } from "vitest";

import { joinBulkSummary, runJoinBulk } from "./join-request-bulk";

describe("join request bulk", () => {
  it("runs every id, keeps going past a failure and reports it", async () => {
    const seen: string[] = [];
    const out = await runJoinBulk(["a", "b", "c"], async (id) => {
      seen.push(id);
      if (id === "b") throw new Error("Already a member");
    });
    expect(seen).toEqual(["a", "b", "c"]);
    expect(out.done).toEqual(["a", "c"]);
    expect(out.failed).toEqual([{ id: "b", message: "Already a member" }]);
    expect(joinBulkSummary("Approved", 3, out)).toBe("Approved 2 of 3 requests · 1 failed");
  });

  it("names a clean run", async () => {
    const out = await runJoinBulk(["a"], async () => undefined);
    expect(joinBulkSummary("Rejected", 1, out)).toBe("Rejected 1 request");
  });
});
