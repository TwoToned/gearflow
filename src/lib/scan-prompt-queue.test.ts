import { describe, it, expect } from "vitest";
import { PROMPT_CAP, bringToFront, enqueue, later, pauseReason, removePrompt, type QueuedPrompt } from "./scan-prompt-queue";

const p = (id: string, kind: QueuedPrompt["kind"], key = id): QueuedPrompt => ({ id, kind, key });

describe("scan prompt queue", () => {
  it("keeps every question, oldest first: a second scan never replaces an open one", () => {
    const q = enqueue(enqueue([], p("1", "accessory", "L1:a1")), p("2", "accessory", "L2:a2"));
    expect(q.map((x) => x.id)).toEqual(["1", "2"]);
  });

  it("a re-scan of something already asked about brings its card to the front, never a second card", () => {
    const q = enqueue([p("1", "borrow", "A"), p("2", "accessory", "B")], p("3", "accessory", "B"));
    expect(q.map((x) => x.id)).toEqual(["2", "1"]);
  });

  it("Later sends the head to the back; remove drops one", () => {
    const q = [p("1", "accessory"), p("2", "borrow"), p("3", "add")];
    expect(later(q).map((x) => x.id)).toEqual(["2", "3", "1"]);
    expect(removePrompt(q, "2").map((x) => x.id)).toEqual(["1", "3"]);
    expect(bringToFront(q, "3").map((x) => x.id)).toEqual(["3", "1", "2"]);
  });

  it("pauses only for a blocking head, or at the cap", () => {
    expect(pauseReason([])).toBeNull();
    expect(pauseReason([p("1", "accessory")])).toBeNull();
    expect(pauseReason([p("1", "checkMode")])).toBe("answer");
    expect(pauseReason([p("1", "add")])).toBe("answer");
    expect(pauseReason([p("1", "unseal")])).toBe("answer");
    // A blocking question parked behind the head does not pause.
    expect(pauseReason([p("1", "borrow"), p("2", "checkMode")])).toBeNull();
    expect(pauseReason(Array.from({ length: PROMPT_CAP }, (_, i) => p(String(i), "accessory")))).toBe("cap");
  });
});
