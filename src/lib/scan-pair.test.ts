// @vitest-environment node
//
// src/lib/scan-pair.ts: the browser half of the phone-as-scanner code (FEATUREDOCS/85). The secret is 128 bits of
// base64url, the URL carries it in the fragment, a scanned value is a pairing code only on this origin, and the
// browser's hash equals the server's.
import { describe, expect, test } from "vitest";
import { buildPairUrl, deviceLabelFrom, hashPairSecret, isPairScanResult, makePairSecret, parsePairUrl } from "./scan-pair";
import { PAIR_SECRET_PATTERN, hashPairSecret as serverHash } from "../../convex/lib/scanPairing";
import { createHash } from "node:crypto";

const ORIGIN = "https://flow.rvlt.app";
const ID = "n2dcc5wadhj27z5l4zitlyc7";

describe("scan-pair", () => {
  test("a secret is 22 base64url characters and never repeats", () => {
    const seen = new Set<string>();
    for (let i = 0; i < 200; i++) {
      const s = makePairSecret();
      expect(s).toMatch(PAIR_SECRET_PATTERN);
      seen.add(s);
    }
    expect(seen.size).toBe(200);
  });

  test("the hash is SHA-256 hex, the same on both sides", async () => {
    const s = makePairSecret();
    const expected = createHash("sha256").update(s).digest("hex");
    expect(await hashPairSecret(s)).toBe(expected);
    expect(await serverHash(s)).toBe(expected);
  });

  test("the URL keeps the secret in the fragment and round-trips", () => {
    const secret = makePairSecret();
    const url = buildPairUrl(`${ORIGIN}/`, ID, secret);
    expect(url).toBe(`${ORIGIN}/pair/${ID}#${secret}`);
    expect(new URL(url).search).toBe("");
    expect(parsePairUrl(url, ORIGIN)).toEqual({ sessionId: ID, secret });
  });

  test("only this origin's well-formed codes parse", () => {
    const secret = makePairSecret();
    expect(parsePairUrl(`https://evil.example/pair/${ID}#${secret}`, ORIGIN)).toBeNull();
    expect(parsePairUrl(`${ORIGIN}/pair/${ID}`, ORIGIN)).toBeNull();
    expect(parsePairUrl(`${ORIGIN}/pair/${ID}#short`, ORIGIN)).toBeNull();
    expect(parsePairUrl(`${ORIGIN}/assets/${ID}#${secret}`, ORIGIN)).toBeNull();
    expect(parsePairUrl(`${ORIGIN}/pair/BAD..ID#${secret}`, ORIGIN)).toBeNull();
    expect(parsePairUrl("ASSET-0001", ORIGIN)).toBeNull();
  });

  test("device labels", () => {
    expect(deviceLabelFrom("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)")).toBe("iPhone");
    expect(deviceLabelFrom("Mozilla/5.0 (Linux; Android 15; Pixel 9) Mobile Safari")).toBe("Android phone");
    expect(deviceLabelFrom("Mozilla/5.0 (Linux; Android 15; Tab)")).toBe("Android tablet");
    expect(deviceLabelFrom("curl/8")).toBe("Phone");
  });

  test("a handler's result is read only when well-formed", () => {
    expect(isPairScanResult({ tone: "ok", message: "Done" })).toBe(true);
    expect(isPairScanResult({ tone: "great", message: "Done" })).toBe(false);
    expect(isPairScanResult(undefined)).toBe(false);
  });
});
