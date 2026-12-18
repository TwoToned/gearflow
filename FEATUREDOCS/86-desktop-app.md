# 86 — Desktop app (macOS and Windows shell)

Spec: the "RVLT Flow desktop app spec" doc (Shell choice, Architecture, Code signing).
Design it builds on: `docs/designs/native-app.md` (remote URL mode, the capability bridge).

## What it is

A Tauri 2 window around the live site. Code lives in `desktop/src-tauri/`, beside the web app,
so web and shell version together.

- **Remote URL mode.** The window loads `https://flow.rvlt.app`. Every web deploy reaches the
  desktop app at once; the shell only needs a new release when its Rust code changes.
- **One window, one site.** Links to the app's own origin stay in the window. Any other web,
  mail or phone link opens in the system browser or mail app; every other scheme is ignored
  (`desktop/src-tauri/src/nav.rs`).
- **Native commands only for the app.** `capabilities/flow.json` lets only
  `https://flow.rvlt.app/*` call the shell's commands. Debug builds add the dev server origin
  at runtime; release builds never do.
- **The shell announces itself.** Before the page's scripts run, the shell defines a frozen
  `window.__RVLT_SHELL__ = { platform, version, capabilities }`. The web side reads it in
  `src/lib/native/platform.ts`, the one place that knows a shell exists.

## Web side: `src/lib/native/`

- `detectPlatform()` returns `{ platform, shellVersion, capabilities }`, with platform one of
  `web`, `pwa`, `macos-shell`, `windows-shell`. A malformed shell report is ignored (plain web).
- `?__shell=macos|windows` pretends to be that shell for the rest of the tab (`?__shell=off`
  stops it), so shell-only UI can be tested in a browser. Production builds ignore it.
- The `page_load` event carries `platform` (FEATUREDOCS/61).

Features ask whether a capability is available, never which platform they're on. Without the
`label-printing` build flag the shell implements no capabilities, so every page behaves exactly
as in a browser.

## Direct label printing (`print.label`, behind a build flag)

Built only with `cargo tauri build --features label-printing`; the shell then lists `print.label`
in its report. **Not yet tested on a printer**: keep the flag off for releases until the
phase 2 spike prints a real label on a Mac and a Windows PC.

- `src/lib/labels/zpl.ts`: one label definition (mm sizes, text / Code 128 / QR / box) → ZPL.
  All field text goes through `^FH` hex escapes, so label text can never start a ZPL command.
  Micro QR (needs a `^GFA` bitmap) is not supported yet.
- `src/lib/labels/test-tag-label.ts`: the 89 × 36 mm test & tag label, the one size confirmed so far.
- `src/lib/native/capabilities.ts`: the bridge. `useCapability("print.label")` is `available` only
  in a shell that lists it; the page then sees `listPrinters`, `addNetworkPrinter`, `printZpl`.
- `desktop/src-tauri/src/print.rs`: printers saved on this computer (`printers.json` in the app
  config folder). The page passes a saved printer id and ZPL, never a host, port or path. A network
  printer is added only after a native confirm dialog, only on a private IPv4 address, port 9100.
  Before a network job the shell asks the Zebra for its status (`~HS`) and names out of labels,
  head open, out of ribbon or paused. macOS queues print raw through `lp`; Windows queues are
  not built yet (network printers work on both).
- Print tags (test & tag): in the desktop app, the first print asks for a printer (or to add one)
  and the resolution; after that it prints with no dialog and says `Printed 24 labels on Zebra`.
  A failed print names the printer and the reason and offers `Print with dialog instead`.
  The choice is kept per label type on this computer.

Still to do once a printer arrives: the other print verbs (asset tags, case and bin labels),
Micro QR, Windows raw queues and driver raster printing, and a Printers panel in settings.

## Building it (unsigned)

See `desktop/README.md`. Release builds are unsigned until the RVLT Labs Apple Developer
and Microsoft Artifact Signing accounts exist; the README lists what signing needs.

## Not in 0.1

- Offline launcher and local store: the native-app design's offline phase.
- Auto-updates and the `desktop-release.yml` workflow: need the signing keys and an update key.
- Google / Microsoft sign-in inside the window: those pages open in the system browser.
  Email + password and passkeys work in the window. Returning by deep link is a later step.
