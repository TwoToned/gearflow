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

Features ask whether a capability is available, never which platform they're on. Version 0.1
of the shell implements no capabilities, so every page behaves exactly as in a browser.

## Building it (unsigned)

See `desktop/README.md`. Release builds are unsigned until the RVLT Labs Apple Developer
and Microsoft Artifact Signing accounts exist; the README lists what signing needs.

## Not in 0.1

- Direct label printing (`print.label`): waits for a label printer (spec, Build order).
- Offline launcher and local store: the native-app design's offline phase.
- Auto-updates and the `desktop-release.yml` workflow: need the signing keys and an update key.
- Google / Microsoft sign-in inside the window: those pages open in the system browser.
  Email + password and passkeys work in the window. Returning by deep link is a later step.
