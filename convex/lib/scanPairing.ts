/**
 * Phone as scanner (desktop app spec, phase 1): the pure rules for a laptop ↔ phone scan session.
 *
 * ONE place for the timings, the session's effective state and the secret's hash, shared by the Convex module
 * (`convex/scanSessions.ts`) and its tests. The browser builds and reads the pairing URL in `src/lib/scan-pair.ts`;
 * the secret's hash is computed here and there with the same SHA-256 hex, and a parity test keeps them equal.
 *
 * Lifecycle: `waiting` (QR on the laptop) → `requested` (a phone claimed the code) → `active` (the laptop allowed it)
 * → `ended`. Time never writes a row by itself: `effectiveStatus` derives "ended" from the clocks on read and on
 * every write, and the sweep (`scanSessions.sweep`) only tidies rows up later.
 */

/** An unclaimed code is good for 2 minutes. */
export const PAIR_CODE_TTL_MS = 2 * 60_000;
/** A claimed phone waits this long for the laptop's Allow before the request lapses. */
export const PAIR_REQUEST_TTL_MS = 5 * 60_000;
/** An active session with no scan (and no laptop activity) for 30 minutes ends. */
export const PAIR_IDLE_TTL_MS = 30 * 60_000;
/** The laptop page pings every 20 s while a session is open; 75 s of silence = the page closed. */
export const PAIR_HEARTBEAT_MS = 20_000;
export const PAIR_LAPTOP_GONE_MS = 75_000;
/** Ended sessions (and their events) are deleted after a day. */
export const PAIR_RETENTION_MS = 24 * 60 * 60_000;

/** The QR secret: 128 bits, base64url (22 chars). The server only ever stores its hash. */
export const PAIR_SECRET_BYTES = 16;
export const PAIR_SECRET_PATTERN = /^[A-Za-z0-9_-]{22}$/;
/** A SHA-256 hex digest. */
export const PAIR_HASH_PATTERN = /^[0-9a-f]{64}$/;

/** Longest raw value a phone may send (the same cap as an offline scan, `scanIntake`). */
export const PAIR_RAW_MAX = 512;
export const PAIR_DEVICE_LABEL_MAX = 60;
export const PAIR_RESULT_MESSAGE_MAX = 120;
/** The phone shows its last n results; the laptop reads at most n pending scans per tick. */
export const PAIR_RECENT_LIMIT = 20;
export const PAIR_PENDING_LIMIT = 50;

export type ScanSessionStatus = "waiting" | "requested" | "active" | "ended";
export type ScanSessionEndReason = "denied" | "ended_by_laptop" | "ended_by_phone" | "expired" | "idle" | "laptop_gone";
export type PairResultTone = "ok" | "warn" | "error";

export interface ScanSessionClock {
  status: ScanSessionStatus;
  expiresAt: number;
  requestedAt?: number;
  lastActivityAt: number;
  laptopSeenAt: number;
}

export type EffectiveScanSession =
  | { status: "waiting" | "requested" | "active" }
  | { status: "ended"; reason: ScanSessionEndReason | null };

/**
 * Where a session really stands at `now`, from its stored status and its clocks. A stored `ended` stays ended; any
 * open session ends when the laptop page has gone quiet; an unclaimed code ends at `expiresAt`; a phone's request
 * lapses after `PAIR_REQUEST_TTL_MS`; an active session ends after `PAIR_IDLE_TTL_MS` without a scan.
 */
export function effectiveStatus(s: ScanSessionClock, now: number): EffectiveScanSession {
  if (s.status === "ended") return { status: "ended", reason: null };
  if (now - s.laptopSeenAt > PAIR_LAPTOP_GONE_MS) return { status: "ended", reason: "laptop_gone" };
  if (s.status === "waiting" && now > s.expiresAt) return { status: "ended", reason: "expired" };
  if (s.status === "requested" && now - (s.requestedAt ?? s.lastActivityAt) > PAIR_REQUEST_TTL_MS) {
    return { status: "ended", reason: "expired" };
  }
  if (s.status === "active" && now - s.lastActivityAt > PAIR_IDLE_TTL_MS) return { status: "ended", reason: "idle" };
  return { status: s.status };
}

/** SHA-256 of the secret as lower-case hex (Web Crypto: the Convex runtime, browsers and Node all have it). */
export async function hashPairSecret(secret: string): Promise<string> {
  const bytes = new TextEncoder().encode(secret);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Constant-time string compare for two hex digests of the same length. */
export function sameDigest(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** A device label the laptop can show by name ("Jayden's iPhone"): trimmed, single-line, capped. */
export function cleanDeviceLabel(label: string): string {
  const one = label.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim();
  return one.slice(0, PAIR_DEVICE_LABEL_MAX) || "Phone";
}

/** The words a phone shows when its session has ended, by reason. */
export const END_WORDS: Record<ScanSessionEndReason, string> = {
  denied: "The laptop said no to this phone.",
  ended_by_laptop: "The laptop ended the session.",
  ended_by_phone: "You ended the session.",
  expired: "This code has expired. Show a new code on the laptop.",
  idle: "The session ended after 30 minutes without a scan.",
  laptop_gone: "The laptop page was closed, so the session ended.",
};
