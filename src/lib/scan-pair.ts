/**
 * Phone as scanner (FEATUREDOCS/85): the browser half of the pairing code.
 *
 * The laptop makes a 128-bit secret, keeps it in memory, sends only its SHA-256 to Convex and draws a QR of
 * `<origin>/pair/<sessionId>#<secret>`. The secret rides in the URL FRAGMENT, which browsers never send to a server
 * or put in a Referer, so it reaches only the phone that reads the QR. The server rules (timings, hash, effective
 * state) are `convex/lib/scanPairing.ts`; the hash here must stay byte-for-byte equal to it (parity test).
 */
import { PAIR_SECRET_BYTES, PAIR_SECRET_PATTERN, hashPairSecret, type PairResultTone } from "../../convex/lib/scanPairing";

export { hashPairSecret };

/** A fresh secret: `PAIR_SECRET_BYTES` random bytes as unpadded base64url (22 characters). */
export function makePairSecret(): string {
  const bytes = new Uint8Array(PAIR_SECRET_BYTES);
  crypto.getRandomValues(bytes);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

const SESSION_ID = /^[a-z0-9]{10,40}$/;

/** The URL the laptop's QR holds. */
export function buildPairUrl(origin: string, sessionId: string, secret: string): string {
  return `${origin.replace(/\/+$/, "")}/pair/${encodeURIComponent(sessionId)}#${secret}`;
}

/**
 * Read a scanned value as a pairing URL for THIS app (same origin), or null. Anything else (another site, a
 * malformed id or secret) is not a pairing code, so a phone never follows a QR that points somewhere else.
 */
export function parsePairUrl(value: string, origin: string): { sessionId: string; secret: string } | null {
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    return null;
  }
  if (url.origin !== origin) return null;
  const m = /^\/pair\/([^/]+)\/?$/.exec(url.pathname);
  if (!m) return null;
  const sessionId = decodeURIComponent(m[1]!);
  const secret = url.hash.replace(/^#/, "");
  if (!SESSION_ID.test(sessionId) || !PAIR_SECRET_PATTERN.test(secret)) return null;
  return { sessionId, secret };
}

/** A short name for this phone the laptop shows ("iPhone", "Android phone"), from the user agent. */
export function deviceLabelFrom(userAgent: string): string {
  if (/iPhone/i.test(userAgent)) return "iPhone";
  if (/iPad/i.test(userAgent)) return "iPad";
  if (/Android/i.test(userAgent)) return /Mobile/i.test(userAgent) ? "Android phone" : "Android tablet";
  if (/Macintosh|Mac OS X/i.test(userAgent)) return "Mac";
  if (/Windows/i.test(userAgent)) return "Windows computer";
  return "Phone";
}

/** One id per read, so a retried send (a flaky connection) is the same read on the server. */
export function newClientScanId(): string {
  return typeof crypto.randomUUID === "function" ? crypto.randomUUID() : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

/** What a laptop scan handler may hand back for the phone to show; any other return means "sent". */
export interface PairScanResult {
  tone: PairResultTone;
  message: string;
}

export function isPairScanResult(v: unknown): v is PairScanResult {
  if (!v || typeof v !== "object") return false;
  const r = v as Record<string, unknown>;
  return (r.tone === "ok" || r.tone === "warn" || r.tone === "error") && typeof r.message === "string";
}
