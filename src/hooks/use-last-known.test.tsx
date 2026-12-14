// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { renderHook } from "@testing-library/react";
import { useLastKnown } from "./use-last-known";

describe("useLastKnown", () => {
  it("keeps the last value while the read is undefined, per key", () => {
    const { result, rerender } = renderHook(({ v, k }: { v: string | undefined; k: string }) => useLastKnown(v, k), {
      initialProps: { v: "v1" as string | undefined, k: "job-1" },
    });
    expect(result.current).toBe("v1");
    rerender({ v: undefined, k: "job-1" });
    expect(result.current).toBe("v1");
    rerender({ v: "", k: "job-1" });
    expect(result.current).toBe("v1");
    rerender({ v: "v2", k: "job-1" });
    expect(result.current).toBe("v2");
    rerender({ v: undefined, k: "job-2" });
    expect(result.current).toBeUndefined();
  });
});
