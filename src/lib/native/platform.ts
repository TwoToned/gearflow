/**
 * Which app this page is running in (FEATUREDOCS/86, docs/designs/native-app.md §4-5).
 *
 * `src/lib/native/` is the only place that knows a native shell exists. The
 * desktop shell (desktop/src-tauri) defines a frozen `window.__RVLT_SHELL__`
 * before the page's own scripts run; a plain browser has none. Features should
 * ask whether a capability is available, never which platform they're on.
 */

export type Platform = "web" | "pwa" | "macos-shell" | "windows-shell";

export interface PlatformInfo {
  platform: Platform;
  /** The installed shell's version, or null outside a shell. */
  shellVersion: string | null;
  /** Capability keys the shell implements (`print.label`, …). Empty outside a shell. */
  capabilities: readonly string[];
}

const SHELLS: ReadonlySet<string> = new Set(["macos-shell", "windows-shell"]);
const VERSION = /^\d+\.\d+\.\d+$/;
const CAPABILITY = /^[a-z]+(\.[a-z]+)*$/;
/** sessionStorage key for `?__shell=macos|windows` (non-production builds only). */
export const FORCE_SHELL_KEY = "rvlt:force-shell";

const WEB: PlatformInfo = { platform: "web", shellVersion: null, capabilities: [] };

type ShellWindow = Window & { __RVLT_SHELL__?: unknown };

function validCapabilities(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((c): c is string => typeof c === "string" && CAPABILITY.test(c));
}

/** The shell's own report, or null when it's missing or not the shape the shell sends. */
function shellReport(w: ShellWindow): PlatformInfo | null {
  const s = w.__RVLT_SHELL__;
  if (!s || typeof s !== "object") return null;
  const { platform, version, capabilities } = s as Record<string, unknown>;
  const knownShell = typeof platform === "string" && SHELLS.has(platform);
  const knownVersion = typeof version === "string" && VERSION.test(version);
  if (!knownShell || !knownVersion) return null;
  return { platform: platform as Platform, shellVersion: version, capabilities: validCapabilities(capabilities) };
}

/**
 * `?__shell=macos|windows` pretends to be that shell (no capabilities) so shell-only
 * UI can be tested in a browser; `?__shell=off` stops it. Ignored in production builds.
 */
function sessionStore(w: Window): Storage | null {
  try {
    return w.sessionStorage;
  } catch {
    // Storage can be blocked; the query string still works for this load.
    return null;
  }
}

type ForcedKind = "macos" | "windows";
const isForcedKind = (v: string | null | undefined): v is ForcedKind => v === "macos" || v === "windows";

function forcedShell(w: Window): PlatformInfo | null {
  if (process.env.NODE_ENV === "production") return null;
  const store = sessionStore(w);
  const asked = new URLSearchParams(w.location.search).get("__shell");
  if (asked === "off") store?.removeItem(FORCE_SHELL_KEY);
  if (isForcedKind(asked)) store?.setItem(FORCE_SHELL_KEY, asked);
  const kind = isForcedKind(asked) ? asked : store?.getItem(FORCE_SHELL_KEY);
  if (!isForcedKind(kind)) return null;
  return { platform: `${kind}-shell`, shellVersion: "0.0.0", capabilities: [] };
}

function isInstalledPwa(w: Window): boolean {
  return (
    w.matchMedia?.("(display-mode: standalone)").matches === true ||
    (w.navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

export function detectPlatform(w: Window | undefined = typeof window === "undefined" ? undefined : window): PlatformInfo {
  if (!w) return WEB;
  const shell = shellReport(w as ShellWindow) ?? forcedShell(w);
  if (shell) return shell;
  return isInstalledPwa(w) ? { ...WEB, platform: "pwa" } : WEB;
}

export function isShell(info: PlatformInfo): boolean {
  return SHELLS.has(info.platform);
}
