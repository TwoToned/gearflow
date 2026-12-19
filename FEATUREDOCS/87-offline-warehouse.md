# 87 — Offline warehouse mode

Spec: the "RVLT Flow desktop app spec" doc ("Feature: offline warehouse mode", phase 3).
Design it builds on: `docs/designs/native-app.md` §9 (offline tiers, local store, outbox, security).

Status: **in review (draft PRs).** Part 1 keeps a copy of the warehouse jobs on the device and shows the
sync status. Part 2 adds the offline warehouse screens. Not built yet: the desktop app's own offline
launcher, a general outbox beyond warehouse scans, and moving an asset to a location offline (see "Not yet").
Nothing here changes how a scan is replayed.

## Same model as the phone

Offline on the desktop is the phone's offline mode, not a second one: a cached copy of the data to read, and
a queue of actions (the durable scan intake, `src/lib/scan-intake.ts`) that is replayed through the same
server writes when the connection is back. Phone and desktop share the queue, the replay and the clash rules
below; the desktop part adds the encrypted copy of the jobs so the screens open with no signal.

## When offline and online clash

A scan saved with no signal can arrive after someone else did something online. The server stays the
authority and nothing is overwritten. Before a saved scan is sent, `scanIntake.replayCheck`
(`convex/lib/scanReplay.ts`) compares it with the unit as it is now:

| What happened online meanwhile | What the saved scan does |
|---|---|
| Nothing that touches this unit | Sent the normal way (`scanIntake.commit`), where every gate runs again |
| The unit was already checked out, or already packed | Confirmed with no second write, shown as `Already checked out by Sam` |
| The unit was checked in with the SAME condition | Confirmed with no second write, `Already checked in by Sam` |
| The unit was checked in with a DIFFERENT condition | Held, never applied: `Checked in online as Good by Sam. This scan says Damaged.` The online check-in stands; **Discard saved scan** drops it, or fix the condition on the job and Retry |
| The job's live version moved, the unit went to maintenance or another job, permission was removed | Refused by the server in its own words and kept on the device with Retry and Discard |
| The same scan is sent twice (a retry, flaky wifi) | The operation id makes the second a no-op (`scanReceipts`) |

The check runs only for a scan that hasn't been resolved yet: one already resolved and sent (a lost
acknowledgement) goes straight to `commit`, whose receipt makes it safe to send again.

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

## Offline screens (part 2)

The service worker already serves the public `/offline` page when a page can't load (FEATUREDOCS/19). At a
warehouse URL in the installed app, that page now shows the device copy (`OfflineWarehouse`):

- `/warehouse`: the kept jobs, nearest start first, with when the copy was made.
- `/warehouse/<id>`: the job's gear lines and unit tags, a mode switch (**Pick**, **Check out**, **Check
  in**, with a condition for Check in) and a scan box a barcode scanner types into.
- A scan is checked against the copy (`checkOfflineScan`: on this job, a kit member scans its kit's own
  barcode on Check out and Check in) and then saved by the SAME durable scan intake the online job page uses
  (`ScanIntake.capture`, with the copy's user, org, job and live version). It shows `Saved on this device`.
  When the job page is next open online, `useDurableScans` resolves and sends it through
  `scanIntake.commit`, where every server gate runs again. A clash with something done online meanwhile
  follows "When offline and online clash" above (already done = confirmed, a different check-in condition =
  held with Discard); any other refusal stays on the device in the server's own words.
  A scan held for review (accessories or a kit to confirm) or refused also offers **Discard** in the scan strip
  and the scanner card (`durable-scan-strip.ts` → `secondaryAction`), so a scan the operator gives up on does not
  sit in `n waiting` and the sign-out warning for good. A pending scan, still sending, has none.
- Moving between jobs stays on the offline page (history push, no page load). When the network is back the
  page offers `Open the live page`.
- No copy, a locked copy, or any other route shows the no-signal screen (or the lock note).

The page never reads the server or the session: it reads only this device's encrypted copy.

## Not yet

- **Desktop offline launcher.** The shell loads the live site; offline, the service worker serves this page.
  If the service worker was never installed in the webview (a first launch with no network), the webview
  shows its own error page. The spec's risk list calls for a spike on a real Mac and Windows PC before
  building a shell-side fallback; this container can't run WKWebView or WebView2.
- **A general outbox.** Warehouse scans (pick, check out, check in, packing into a planned case) go through
  the existing scan intake. Other writes (moving an asset to a location, checks, notes) stay online only
  until they are classified `queue` and given an outbox entry.
- **Camera scanning offline.** The camera scanner's WASM needs a session to load, so the offline page takes
  scanner or typed input only.
- **Cases on the offline copy.** A pick saved offline packs into the line's planned case.
