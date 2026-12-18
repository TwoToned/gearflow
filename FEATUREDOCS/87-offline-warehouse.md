# 87 — Offline warehouse mode

Spec: the "RVLT Flow desktop app spec" doc ("Feature: offline warehouse mode", phase 3).
Design it builds on: `docs/designs/native-app.md` §9 (offline tiers, local store, outbox, security).

Status: **part 1 of 3, in review (draft).** This part keeps a copy of the warehouse jobs on the device
and shows the sync status. The offline screens (part 2) and the desktop app's offline launcher (part 3)
build on it. Nothing here changes how a scan is saved or replayed.

## Where it runs

Only in the installed app: the desktop shell (`macos-shell`, `windows-shell`) and the installed PWA
(`offlineModeAvailable()` in `src/lib/offline/available.ts`). A plain browser tab stays online only, so a
shared or borrowed computer never keeps job data.

## What the device keeps

- **Which jobs:** the warehouse pipeline jobs whose window overlaps **7 days back to 30 days ahead**
  (`src/lib/offline/policy.ts`), nearest start first, at most 60. These are the owner's suggested defaults
  from the spec's open questions.
- **Through the same reads:** `warehouseList.bundle` for the list and `warehouseDetail.bundle` per job,
  the reads the warehouse screens make online. They run the org check, the permission guard and the cost
  redaction, so nothing the user can't see online reaches the disk.
- **Only what the offline screens show** (`src/lib/offline/jobs.ts`): job number, name, status, client
  name, dates and live version; per gear line its name, quantity, status, prep status, kit links and tags;
  per unit its tag and status. No prices, contacts, notes or addresses.
- **Snapshot, not delta:** each sync takes a fresh copy of each job (`src/lib/offline/sync.ts`). A job
  that leaves the window or the pipeline, or that the read refuses, is removed (the tombstone). A job whose
  read fails this time keeps its last copy. Delta streams by `updatedAt` (design §9.3) can replace this
  later behind the same functions if the pipeline grows.
- **When:** when the app opens, every 10 minutes while it is open and online, and when the network comes
  back (`src/components/offline/offline-sync.tsx`). Users without `warehouse:read` never sync.

## Security of the copy

- **Encrypted at rest** (`src/lib/offline/vault.ts`): AES-GCM with a non-extractable WebCrypto key made on
  this device for this scope. Each record has its own IV and binds the scope and record name as additional
  data, so a record can't be moved and still decrypt. Follow-up: keep the desktop app's key in the macOS
  Keychain / Windows Credential Manager (spec).
- **Scoped** to one user and org (`user:org`, the same scope as the read cache). Opening it for another
  scope (an org switch, another person) wipes it first.
- **Locked after 7 days** without a successful sync online (`isOfflineLocked`): reads return nothing until
  the next one.
- **Wiped on sign-out** (`signOut` in `src/lib/auth-client.ts`). Signing out while scans are still waiting
  asks first (`guardedSignOut`); the saved scans stay on the device and replay when the same account opens
  the job again.

## Sync status

One quiet status in the top bar (`OfflineStatusChip`): `Offline · 12 waiting`, `Offline`, `Syncing…`,
`3 waiting`, or nothing. `waiting` counts this user's scans in this org saved on the device and not yet
confirmed by the server (`waitingScans` in `src/lib/scan-intake.ts`), across jobs.

## Which writes may be queued

Every write in the API registry now has `offline: "queue" | "never"` (`src/lib/api/registry.generated.ts`),
set from the module's `agentOps` annotation. A write is `never` unless it says `queue`. Only
`scanIntake.commit` (the warehouse scan replay, already gate-checked on the server) is `queue` today. The
generator fails on `queue` for a query or a `danger: "high"` write (gate 7).
