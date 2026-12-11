import { describe, it, expect } from "vitest";
import { eventKey } from "./keyboard-event-key";

describe("eventKey", () => {
  it("lowercases a real key", () => {
    expect(eventKey({ key: "V" })).toBe("v");
    expect(eventKey({ key: "ArrowDown" })).toBe("arrowdown");
  });

  it("returns '' for an autofill-style event with no key instead of throwing", () => {
    expect(eventKey({} as KeyboardEvent)).toBe("");
    expect(eventKey({ key: undefined })).toBe("");
    // The real shape Chrome dispatches on autofill: a KeyboardEvent whose key is undefined.
    const autofill = new Event("keydown") as KeyboardEvent;
    expect(eventKey(autofill)).toBe("");
  });
});
