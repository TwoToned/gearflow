# Native app: one web app, a thin native shell, a capability bridge

**Status:** proposed (design only, nothing built)
**Owner:** Jayden Nawotka
**Date:** 2026-12-14
**Related:** [FEATUREDOCS/19](../../FEATUREDOCS/19-mobile-pwa.md) (mobile + PWA), [FEATUREDOCS/17](../../FEATUREDOCS/17-notifications.md)
(notifications), [barcode-scanner-2d.md](./barcode-scanner-2d.md), CLAUDE.md "The camera scanner is ONE WASM engine"

## 1. Goal

Put Flow on phones as an installable app that can use the phone's hardware, starting with the two things the
owner named:

1. **Barcode scanning** that is as fast and dependable as a dedicated scanner (torch, autofocus, continuous
   scan, hardware scanners).
2. **Notifications that arrive reliably**, on iPhone as well as Android, without asking anyone to "add to Home
   Screen" first.

And do it so that **any later phone capability** (NFC, label printers, location, widgets, a watch, a desktop
app, offline work) slots in without re-architecting. Flexibility is the main requirement: every choice below
keeps the web app as the one product and makes native a set of optional, swappable capabilities.

## 2. Where we are

| Area | Today |
|---|---|
| Install | PWA: `public/manifest.json`, `@ducanh2912/next-pwa` service worker, `/offline` page |
| Scanning | ZXing-C++ WASM (`src/lib/barcode/`), one engine on every platform; works in iOS standalone; **torch and zoom absent on iOS** (WebKit exposes neither) |
| Scan routing | `useScanTarget` registry (`src/components/scanner/scan-target.tsx`); shell falls back to `scanLookup.resolve` |
| Push | Plumbing only: VAPID sender `src/lib/web-push.ts`, SW handler `worker/index.ts`, `pushSubscriptions` table, `usePushSubscription`. **No feature sends a push** (the follow-up push was removed with the follow-up engine) |
| RVLT Binder | Same model as Flow: an installable PWA (`vite-plugin-pwa`, PowerSync offline). Not a store app |

Limits of the PWA we cannot code around:

- **iOS web push** only works for a Home-Screen install (iOS 16.4+), subscriptions can be dropped silently,
  there is no silent/background push, and no background sync.
- **iOS has no Web NFC, Web Bluetooth, Web Serial or Web USB**: no NFC tags, no Bluetooth label printers.
- **iOS camera** in WKWebView exposes no torch, and the camera permission is re-asked across PWA launches.
- **Android** is fine for push via Chrome, but hardware scanners (Zebra DataWedge, Honeywell) talk to apps by
  intent, not to web pages.

## 3. Options considered

| Option | iOS push | Scanner | Other hardware | Cost | Verdict |
|---|---|---|---|---|---|
| A. Harden the PWA (Binder model) | Weak | Today's, no iOS torch | Little on iOS | Lowest | **Keep regardless**; not enough alone |
| B. Android TWA (Bubblewrap) | n/a | Today's | Android only | Low | Superseded by C on Android |
| **C. Capacitor shell over the live site** | **Native APNs/FCM** | Native + torch + hardware scanners | Everything via plugins | Medium | **Chosen** |
| D. Expo / React Native rewrite | Native | Native | Everything | Very high (whole UI again) | Not now; see §11 companion |
| E. Tauri 2 mobile | Possible | Possible | Smaller plugin ecosystem | Medium | Watch; the bridge (§5) keeps the door open |

**Why C.** It keeps ONE product (the web app every desktop user already uses), adds real native push and
hardware on top, and costs a shell rather than a rewrite. Because the bridge in §5 hides the shell behind an
interface, moving later from Capacitor to Tauri or to a React Native host is a shell swap, not an app change.

**Why remote URL mode, not a bundled build.** Flow uses server actions, server routes and SSR; it cannot be
`next export`ed into the app bundle. The shell loads `https://flow.rvlt.app` (or the dev / preview origin, §7).
Upside: every web deploy reaches the app instantly, no store release for UI changes. The store build changes
only when the native layer changes.

## 4. Architecture

```
┌──────────────────────── native shell (iOS / Android) ────────────────────────┐
│  WKWebView / Android WebView  ──loads──►  https://flow.rvlt.app               │
│  Native plugins: push · scanner · nfc · printer · haptics · biometrics · …    │
│  Shell config: allowed origins, deep-link domains, plugin manifest            │
└───────────────────────────────▲──────────────────────────────────────────────┘
                                │ Capacitor bridge (JS ⇄ native)
┌───────────────────────────────┴──── web app (unchanged product) ─────────────┐
│  src/lib/native/  ← THE ONLY place that knows a shell exists                  │
│    platform.ts      detect: web | pwa | ios-shell | android-shell (+ version) │
│    capabilities.ts  registry: capability → { available(), impl, webFallback } │
│    push/ scan/ nfc/ print/ haptics/ share/ auth/ …  one folder per capability │
│  Features call capabilities, never Capacitor directly (lint-enforced)         │
└──────────────────────────────────────────────────────────────────────────────┘
                                │
┌───────────────────────────────┴──── server ──────────────────────────────────┐
│  Notification events (ONE catalogue) → preferences → delivery channels        │
│  channels: web push (VAPID) · APNs · FCM · email · in-app bell · (future)     │
└──────────────────────────────────────────────────────────────────────────────┘
```

Three rules make it expandable:

1. **Features ask for a capability, not a platform.** A page asks "can I scan with torch?" or "can I print a
   label?", never "am I on iOS?". `src/lib/native/` is the single seam; an ESLint `no-restricted-imports`
   rule forbids `@capacitor/*` anywhere else (same shape as the existing react-pdf / pdfme single-call-site
   rules).
2. **Every capability has a web fallback or is absent.** Matches the app's absent-not-disabled rule: on the
   plain web a capability with no fallback is simply not offered, never a dead button.
3. **The server never assumes a channel.** It emits an event; delivery picks whatever channels the user has.
   A new channel (watch, desktop, SMS, Slack) is a new adapter, not a change to any event.

## 5. The capability bridge (`src/lib/native/`)

```ts
// capabilities.ts — the one registry (pure data + lazy imports)
export type CapabilityKey =
  | "push" | "scan.camera" | "scan.hardware" | "scan.torch"
  | "nfc.read" | "nfc.write" | "print.label" | "haptics"
  | "biometric.unlock" | "share" | "files.pick" | "geo.position"
  | "badge" | "deeplink" | "keepAwake";            // grows by adding a row

interface Capability<Api> {
  key: CapabilityKey;
  available(): Promise<boolean>;     // feature-detected at runtime, never by UA string
  load(): Promise<Api>;              // lazy: native impl in a shell, web impl or null otherwise
  minShellVersion?: string;          // an older installed shell simply reports unavailable
}
```

- **Lazy.** Native plugin JS is dynamically imported only inside a shell, so the web bundle does not grow.
- **Versioned.** The shell reports its version and plugin list at startup (`platform.ts`). The live web app
  can be newer than the installed shell (remote mode), so a capability whose plugin the shell lacks reports
  `available() === false` and the UI falls back. This is what lets web and native ship independently.
- **Hooks.** `useCapability(key)` returns `{ status: "checking" | "available" | "unavailable", api }`, the same
  shape `usePushSubscription`'s `support` already uses.
- **Testing.** Each capability folder has a fake implementation; `platform.ts` can be forced in tests and
  Playwright (`?__shell=ios` in non-prod only) so shell-only UI is covered in CI without a device.

## 6. Notifications (phase 1)

### 6.1 One event catalogue

`src/lib/notifications/events.ts` (plain module, shared with Convex through a `convex/lib` mirror plus a
parity test, like `AUTO_STATUS_KEYS`): ONE row per notifiable event:

```ts
{ key: "crew.offer.received", audience: "crewMember", defaultChannels: ["push", "email"],
  urgency: "high", groupBy: "assignmentId", deepLink: (e) => `/crew/me/offers/${e.assignmentId}`,
  resource: "crew", copy: { title, body } }
```

Candidate first events (owner to confirm): crew offer received / answered, job confirmed, payment landed,
return overdue, gear short / overbooked on a held job, mention in a discussion, task assigned / due,
maintenance due. The catalogue is the only place an event is defined; the bell, email and push all read it
(R-3.1).

### 6.2 Preferences

Per user, per event, per channel, stored as opt-OUTs only (absent = the row's default, the same convention
as the auto-status switches). Org admins can set org defaults and hard-disable events. Quiet hours per user
(org timezone default). Settings → Notifications reads the catalogue, so a new event appears there with no UI
work.

### 6.3 Delivery targets (generalise `pushSubscriptions`)

Replace the web-only table with one `deliveryTargets` table (migration copies existing rows as `kind: "webpush"`):

```ts
deliveryTargets: {
  id, organizationId, userId,
  kind: "webpush" | "apns" | "fcm" | string,   // open string: future kinds need no schema change
  token,                    // endpoint or device token
  keys?: { p256dh, auth },  // webpush only
  deviceLabel?, appVersion?, platform?, lastSeenAt, failureCount, disabledAt?
}
```

### 6.4 Sender

`src/lib/notifications/deliver.ts`: event → audience → preferences → targets → **channel adapter**
(`webpush` = today's `sendWebPush`, `apns`, `fcm`, `email`, `inApp`). Adapters share one interface
(`send(target, message) → { ok } | { gone } | { retry }`): `gone` disables the target, `retry` backs off. One
idempotency key per (event, user) so a retry never double-notifies. Runs from Convex actions / the existing
cron path. Every send is logged (event key, channel, result; no message body: PII inventory).

Recommended: send APNs directly (token-based `.p8` auth, HTTP/2) and Android through FCM, or FCM for both if
one dependency is preferred. Either sits behind the adapter, so the choice is reversible.

### 6.5 Client

`push` capability: in a shell, register with the native plugin and store an `apns`/`fcm` target; in a PWA,
today's VAPID flow; on plain iOS Safari, show "Install the app for notifications". Notification taps open the
row's `deepLink` inside the app (§7). Rich actions (Accept / Decline on a crew offer) are a later step, driven
by an `actions` field on the catalogue row.

## 7. Shell, links and auth

- **Origins.** One shell build per environment (prod, dev) via config, or a hidden env switch in dev builds.
  Navigation outside allowed origins opens the system browser.
- **Deep links.** Universal Links (iOS `apple-app-site-association`) and App Links (Android `assetlinks.json`)
  served from `public/.well-known/`, so a `flow.rvlt.app/...` link in an email opens the app if installed and
  the site if not. Push taps use the same paths.
- **Auth.** Same-origin cookies work in the WebView. Passkeys need the associated-domains entitlement
  (`webcredentials:flow.rvlt.app`). Xero and SSO OAuth flows open in the system browser / ASWebAuthentication
  and return via a deep link.
- **Biometric unlock** (later): optional app-lock that gates the WebView with Face ID / fingerprint; it never
  stores credentials.
- **Splash, status bar, safe areas**: reuse the PWA's espresso theme and the existing `env()` safe-area rules.

## 8. Scanning (phase 2)

- **Same engine rule.** CLAUDE.md forbids a second decoder. Native scanning therefore uses **ZXing-C++ native
  builds** (the same library as the WASM) inside a custom Capacitor plugin, not ML Kit / Vision (which cannot
  read Micro QR or rMQR). The round-trip decoder tests extend to the native plugin's format list. Using ML Kit
  instead would need an owner decision and a POLICY §15 exception.
- **Torch, zoom, autofocus, continuous scan, haptic + sound on read** come from the native camera.
- **Hardware scanners.** `scan.hardware`: Zebra DataWedge / Honeywell intents on Android; Bluetooth HID
  scanners keep working as keyboard input everywhere.
- **Integration.** Every source feeds the existing ScanTarget registry: one `scan(value, { source })` entry,
  so pages never learn where a scan came from. The WASM scanner stays the web fallback.

## 9. Later capabilities (each = one capability folder + one registry row)

| Capability | Use in Flow | Notes |
|---|---|---|
| NFC read / write | Tap an NFC asset tag instead of scanning; write tags at intake | iOS needs NFC entitlement |
| Label printing | Print asset / case labels to Brother, Zebra, Dymo over Bluetooth / Wi-Fi | Vendor SDK plugins; web fallback = PDF |
| Badge count | Overdue returns / offers on the app icon | Reads the nav-count sources |
| Location | Delivery / collection check-in, crew arrival | Opt-in, foreground first |
| Widgets / Live Activities | Today's jobs, a load-out in progress | Native UI, fed by an API read |
| Share in / out | Share a PDF into a job's Files | Share target |
| Offline floor | Warehouse scanning with no signal | Builds on the existing `scanIntake` durable ops |
| Watch / desktop shell | Wrist alerts; Electron/Tauri desktop app | New channel adapter / new shell, same bridge |

## 10. Build, release, operations

- Repo layout: `native/` (Capacitor config, `ios/`, `android/`, custom plugins) in this repo, so web and shell
  version together. pnpm workspace package; no change to the web build.
- CI: a separate workflow builds signed iOS (Fastlane / Xcode Cloud) and Android (Gradle) artefacts on tags.
  Web deploys stay as they are.
- Stores: Apple Developer ($99/yr), Google Play ($25 once). Guideline 4.2 risk is addressed by shipping native
  push + native scanner in the first store build. TestFlight + Play internal track first.
- Telemetry: PostHog with a `platform` / `shellVersion` super-property (no new PII).
- Policy: privacy manifest + data-safety form (device token, camera); update `docs/pii-inventory.md`.

## 11. Phases

| Phase | Ships | Rough effort |
|---|---|---|
| 0 | PWA hardening: first real push events over web push, notification settings, catalogue + `deliveryTargets` | 1–2 weeks |
| 1 | Capacitor shell (iOS + Android), bridge, deep links, auth fixes, APNs/FCM adapters, TestFlight / internal track | 2–3 weeks |
| 2 | Native ZXing-C++ scanner plugin, torch, hardware scanners | 2 weeks |
| 3 | NFC, label printing, badge | 1–2 weeks each |
| 4+ | Widgets, location, offline floor, optional focused native companion (Expo) for the warehouse | per item |

Phase 0 is useful on its own and is required by every later phase (the server side of notifications is the
same whatever delivers them).

## 12. Open decisions for the owner

1. First notification events (list in §6.1).
2. APNs direct + FCM, or FCM for both.
3. Store listing name / org (RVLT Labs?) and whether Binder should share the shell and bridge later.
4. Native scanner engine: ZXing-C++ (recommended, keeps the one-engine rule) or ML Kit with an exception.
5. One shell per environment, or one shell with a dev-only origin switch.

## 13. Risks

| Risk | Mitigation |
|---|---|
| App Store rejects a "website wrapper" | Ship native push + scanner in v1; deep links; biometric lock |
| Web app newer than installed shell | Capability versioning (§5): missing plugin = unavailable, web fallback |
| Two notification paths drift | One catalogue, one sender, channel adapters only |
| WebView quirks vs Safari | Existing iOS rules already target WKWebView; Playwright + a device smoke list per release |
| Lock-in to Capacitor | All shell access behind `src/lib/native/`; swapping shells touches only that folder |
