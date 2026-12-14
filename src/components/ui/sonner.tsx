"use client";

import { useSyncExternalStore } from "react";
import { Toaster as Sonner, type ToasterProps } from "sonner";
import { useIsMobile } from "@/hooks/use-mobile";
import { isCameraOpen, subscribeCameraOpen } from "@/lib/camera-open-store";

function Toaster(props: ToasterProps) {
  const cameraOpen = useSyncExternalStore(subscribeCameraOpen, isCameraOpen, () => false);
  const isMobile = useIsMobile();
  return (
    <Sonner
      // bottom-center stacks above the mobile tab bar / safe-area (§15.5/§16.10). With a camera open on a phone the
      // scanner panel's buttons sit at the bottom, so toasts go to the top, over the viewport (camera-open-store).
      // theme is left to the consumer (e.g. next-themes) so light mode works.
      position={cameraOpen && isMobile ? "top-center" : "bottom-center"}
      // Below the camera dialog's title row, so a toast never covers its close button.
      mobileOffset={cameraOpen ? { top: "calc(env(safe-area-inset-top, 0px) + 72px)" } : undefined}
      className="toaster group"
      toastOptions={{
        classNames: {
          toast:
            "group toast bg-card border-2 border-border rounded-[var(--r)] shadow-[var(--sh-card)] text-ink text-[13.5px] font-sans",
          title: "font-semibold text-ink",
          description: "text-muted text-[12.5px]",
          actionButton:
            "bg-primary text-white text-[12px] font-semibold rounded-full px-3 py-1",
          cancelButton:
            "bg-paper-2 text-muted text-[12px] font-semibold rounded-full px-3 py-1 border border-border",
          closeButton:
            "border border-border bg-card text-muted hover:text-ink hover:bg-elev rounded-[6px]",
          error: "text-red-text",
          success: "text-ok",
          warning: "text-warn",
          info: "text-blue",
        },
      }}
      {...props}
    />
  );
}

export { Toaster };
