import { detectPlatform } from "@/lib/native/platform";

/**
 * Offline mode runs in the installed app only: the desktop shell and the installed PWA. A plain browser tab
 * stays online only (native-app design §9.3), so a shared or borrowed computer never keeps job data.
 */
export function offlineModeAvailable(): boolean {
  if (typeof window === "undefined") return false;
  return detectPlatform().platform !== "web";
}
