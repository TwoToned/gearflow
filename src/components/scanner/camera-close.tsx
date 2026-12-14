"use client";

import { createContext, useContext } from "react";
import { useScanPanelSlot } from "@/components/scanner/scan-target";

/** Set by `CameraScannerDialog` around its own `panel`, so a panel rendered inside it can close the camera. */
export const CameraCloseContext = createContext<(() => void) | null>(null);

/**
 * Closes whichever camera this live panel sits in: the dialog that renders it directly, or (for a panel a page portals
 * into the shell camera, where React context comes from the page, not the dialog) the shell camera.
 */
export function useCloseCamera(): () => void {
  const direct = useContext(CameraCloseContext);
  const slot = useScanPanelSlot();
  return direct ?? slot.close;
}
