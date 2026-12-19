# RVLT Flow desktop app

A Tauri 2 shell that loads `https://flow.rvlt.app` in its own window. See
`FEATUREDOCS/86-desktop-app.md` for what it does and why.

## Run it during development

Needs Rust (stable, 1.92 or newer) and the Tauri CLI (`cargo install tauri-cli --version "^2"`).
On Linux also install the WebKitGTK 4.1 development packages.

```sh
cd desktop/src-tauri
RVLT_FLOW_URL=http://localhost:3000 cargo tauri dev   # debug build, points at your dev server
cargo test                                            # navigation and shell-info tests
```

Debug builds load `RVLT_FLOW_URL` (default `http://localhost:3000`). Release builds always
load `https://flow.rvlt.app`.

## Build an unsigned release

```sh
cd desktop/src-tauri
cargo tauri build                                       # on a Mac: .app and .dmg
cargo tauri build --target universal-apple-darwin       # Apple silicon + Intel in one
cargo tauri build                                       # on Windows: NSIS .exe (per-user install)
```

Before the first real release, run `cargo tauri icon <1024px source png>` to make the
`.icns` and `.ico` files; the repo only carries PNGs for now.

Or let GitHub build it: **Actions › Desktop build (unsigned) › Run workflow** (`.github/workflows/desktop-build.yml`)
builds the universal macOS `.dmg` and a zipped `.app` on a GitHub Mac runner and keeps them as the run's
artifact for 14 days. It uses no secrets and signs nothing.

Unsigned builds work for testing on your own machines, but macOS Gatekeeper will block a
downloaded unsigned app (right-click › Open to get past it once) and Windows SmartScreen
will warn.

## What signing needs (not set up yet)

Nothing here creates accounts, certificates or secrets. When RVLT Labs is ready:

- **macOS:** Apple Developer Program as the organisation RVLT Labs (needs a D-U-N-S number),
  a Developer ID Application certificate, and an App Store Connect API key for notarisation.
  Set `bundle.macOS.signingIdentity` in `tauri.conf.json` and the `APPLE_*` variables Tauri's
  bundler reads; it signs, enables the hardened runtime and notarises.
- **Windows:** Microsoft Artifact Signing (or an OV certificate with cloud signing), wired in
  through `bundle.windows.signCommand`.
- **Updates:** a separate Tauri updater key pair (`cargo tauri signer generate`), the public key
  in `tauri.conf.json`, `tauri-plugin-updater`, and a `latest.json` on GitHub Releases.
- **CI:** a `desktop-release.yml` workflow on `desktop-v*` tags, with the signing secrets in a
  protected `desktop-release` environment that needs your approval. Not added yet.
