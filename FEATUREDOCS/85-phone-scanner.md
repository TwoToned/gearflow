# Phone as scanner (desktop app spec, phase 1)

A laptop page with a scan input can borrow a phone's camera. The laptop shows a QR; a phone signed in to the same
company scans it; the laptop user allows that phone by name; from then on every read the phone makes runs through the
laptop window's own scan path, exactly as if a USB scanner had typed it, and the phone shows what the laptop made of it.
Spec: the "RVLT Flow desktop app spec" doc, phase 1.

## Where it shows

`ScanDock`'s `phoneScanner` prop adds a phone button beside the camera button, on a fine pointer only (a laptop or
desktop). It is on for the warehouse job (`StageCard`), the floor (lookup and returning) and the Scan page. A paired
phone's reads arrive through the dock's `onScan`, so each surface keeps its own rules, permissions and feedback.
The button is plain until pressed: nothing subscribes and no Convex hook runs until someone pairs.

The shell's Scan (`ShellScan`) recognises a pairing QR for this origin and opens the pairing page, so the app's own
scanner works as well as the phone's camera app.

## Flow

1. **Laptop** (`src/components/scanner/phone-scanner.tsx`): makes a 128-bit secret (`makePairSecret`), sends only its
   SHA-256 (`scanSessions.createNative`) and draws `https://<origin>/pair/<sessionId>#<secret>`. The code is good for
   2 minutes and one phone.
2. **Phone** (`/pair/[sessionId]`, `src/components/scanner/pair-phone-screen.tsx`): reads the secret from the URL
   fragment (never sent to any server), strips it from the address bar and history, and claims
   (`scanSessions.claimNative`). The claim checks the secret's hash (constant-time), the same org and
   `warehouse:scan` on the phone user's own member row, then clears the hash: single use.
3. **Laptop**: shows "Sam's iPhone wants to scan for this window" with Allow / Deny (`respondNative`). Allow writes one
   activity-log row. Nothing flows before Allow.
4. **Phone**: "Start scanning" opens the shared `CameraScannerDialog` (one WASM engine, opened from a tap, torch
   included) in continuous mode. Each read is one `scanSessionEvents` row (`pushScanNative`, idempotent by
   `clientScanId`); the same tag held in frame is sent once per 2 s.
5. **Laptop**: its subscription (`laptopView`) lists unanswered reads in `seq` order; each runs through `onScan` once,
   then `resolveScanNative` writes back `{ tone, message }`. A handler may return `{ tone, message }` (sync or async);
   any other return sends "Sent to the laptop". The phone colours each row and plays the matching scan feedback.

## Ending

Either side's End, the laptop page closing (`pagehide`, else 75 s without the 20 s heartbeat), 30 minutes without a
scan, or an unanswered request after 5 minutes. Time-based ends are derived on every read and write
(`effectiveStatus`, `convex/lib/scanPairing.ts`) and recorded by the `scan-sessions-sweep` cron (every minute), which
also deletes ended sessions and their reads after a day.

## Security

- Browser users only: agent and service tokens are refused on every function (`agentOps` all `denied`).
- The secret is never stored; a wrong, unknown, used or expired code gets ONE message, returned (not thrown) so the
  `scanPairClaim` rate-limit token (10 a minute per user) is spent even on a miss.
- The phone sends raw values and reads back only the laptop's words for its own reads. It never reads tenant data; the
  laptop does all the work with its own user's permissions.
- One phone per session; the laptop names the phone's user and device before allowing it.

## Offline

A phone read sent without a connection waits in the Convex client's queue and goes in order on reconnect; the phone
lists it as "Sending…" until the laptop answers.

## Known limits

- If the phone is not signed in, the login redirect drops the URL fragment, so the code has to be scanned again after
  signing in.
- Results are "Sent to the laptop" until a surface's handler returns its own `{ tone, message }`.

## Tests

`convex/scanSessions.test.ts`, `src/lib/scan-pair.test.ts` (including hash parity with the server),
`src/components/scanner/__tests__/phone-scanner.smoke.test.tsx`, `pair-phone-screen.smoke.test.tsx`.
