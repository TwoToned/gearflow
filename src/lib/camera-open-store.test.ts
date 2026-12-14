import { describe, it, expect, vi } from "vitest";
import { isCameraOpen, markCameraOpen, subscribeCameraOpen } from "./camera-open-store";

describe("camera-open store (toasts move off the scanner panel)", () => {
  it("counts open cameras, so out-of-order closes and a double close can't leave it wrong", () => {
    const cb = vi.fn();
    const off = subscribeCameraOpen(cb);
    const closeA = markCameraOpen();
    const closeB = markCameraOpen();
    expect(isCameraOpen()).toBe(true);
    closeA();
    closeA();
    expect(isCameraOpen()).toBe(true);
    closeB();
    expect(isCameraOpen()).toBe(false);
    expect(cb).toHaveBeenCalledTimes(4);
    off();
  });
});
