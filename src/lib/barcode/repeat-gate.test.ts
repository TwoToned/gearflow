import { describe, expect, it } from "vitest";
import { takeDecodedValue, type LastHit } from "./repeat-gate";

const W = 1500;

function run(frames: Array<[string, number]>): number[] {
  let last: LastHit | null = null;
  const taken: number[] = [];
  for (const [value, at] of frames) {
    const r = takeDecodedValue(last, value, at, W);
    if (r.take) taken.push(at);
    last = r.last;
  }
  return taken;
}

describe("takeDecodedValue", () => {
  it("takes a tag held in view once, however long it is held", () => {
    const frames: Array<[string, number]> = Array.from({ length: 40 }, (_, i) => ["A-1", i * 125]);
    expect(run(frames)).toEqual([0]);
  });

  it("takes the same tag again once it has been out of view for the window", () => {
    expect(run([["A-1", 0], ["A-1", 125], ["A-1", 125 + W + 1]])).toEqual([0, 125 + W + 1]);
  });

  it("takes a different tag straight away", () => {
    expect(run([["A-1", 0], ["B-2", 125], ["A-1", 250]])).toEqual([0, 125, 250]);
  });
});
