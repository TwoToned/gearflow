# UX mockup fidelity: integration report (2026-12-04)

Branch `claude/ux-fidelity-integration`, cut from `origin/main` (has #1450 and the itemised-kit hotfix #1458). Not a PR yet.

## What merged (in order)

| # | Branch | Notes |
|---|---|---|
| 1 | `claude/ux-fidelity-shell-home-3` | shell, Home, Schedule, wizard (clean) |
| 2 | `claude/ux-fidelity-bk-jobtabs-2` | rail, phone job header, Overview / Tasks / Packing, paperwork checklist |
| 3 | `claude/ux-fidelity-bk-equipment-4` | all Equipment; its kit rule is main's |
| 4 | `claude/ux-fidelity-warehouse-3` | warehouse job page |
| 5 | `claude/ux-fidelity-bk-logistics` | Logistics and Finance tabs |
| 6 | `claude/ux-fidelity-bk-people` | People records |
| 7 | `claude/ux-fidelity-bk-forms` | forms, settings, finance hub, timesheets, scan (contains ops-2) |
| 8-9 | `claude/ux-fidelity-lists-3` | contains lists-2 and bk-assets-2, so those two were not merged on their own (assets-2 conflicted with the record pages twice otherwise) |

## Conflicts and how each was resolved

- **Generated API files** (registry, OpenAPI, llms.txt, coverage, MCP manifest): took "ours" on every merge and regenerated once at the end. Gate 6 held (no stable field dropped). `convex/_generated/api.d.ts`: both sides' module lines kept, sorted.
- **Phone header (jobtabs-2 vs shell-home-3)**: two mechanisms for the same prototype head. The job page keeps the in-page compact head (`DetailHeader` `phone`: back, title, meta line, ONE ⋯, tab pills, progress) and no longer publishes to the shell. Every other record keeps the shell mechanism (`phoneIdentity` -> top bar). `rentalDatesLabel` keeps the weekday form (`Wed 12 – Fri 14 Nov · 3 days`); `rentalRangeLabel` stays the shell's.
- **Equipment add bar**: kept both the wizard's `Groups` kind and the job tab's `Templates` chip. `EquipmentAddBar` takes `groups`; the popover takes `templates`.
- **Sub-hire writes**: kept the batch cover (`coverShortfallMany`, `convex/lib/subHireCoverBatch.ts`) and `createPurchaseOrder`. ONE `Sub-hire n short` rule in `bulk-equipment.ts` (`onSubHireShort` + optional `subHireShortCount` for the wizard, which counts its own cover).
- **detail-header / line-row / types**: union of every prop (job `phone`, warehouse phone head, `phoneIdentity`, `link`, `leading`; child `link` / `lead` / `titleExtras`, chips, tag column, `wrapChild`; `RowChip` and the `info` tone).
- **Logistics tab**: bk-logistics serviceRow with `config` threaded into `crewRow`.
- **People vs Logistics crew messaging**: both kept (the job's crew via `sendBulkMessage`; `Message <member>` via `crewDirectMessageSchema`).
- **FEATUREDOCS / docs**: union of both sides' text.
- **Finance hub (forms vs main's format config)**: forms' two-line cells re-threaded with `FormatConfig` (`quoteDateLines`, `invoiceDateLines`, `invoiceStatusLine`).
- **lists-3 vs everything**: model / kit / location pages are now the assets-2 record components (phone identity re-added there); asset, jobs and locations list views keep lists-3 rows with the org format config; one `undoRecord` for maintenance undo with the step words; kit builder keeps `Delete` and `Archive`.

## Overseer changes (each its own commit, with tests)

1. Phone status word (S2) in `LineRow` (`b9924c047`).
2. `leadColumn` on `LineRowList` / `ListPage`; Jobs `#` first (`637158fb9`), Logistics When-first.
3. `subtitle` is a `ReactNode`; Logistics where-line pin + `Directions` link (`where-subtitle.tsx`).
4. Controlled / default expansion (`RowExpansion`); Logistics Expand all / Collapse all is real state (`useServiceExpansion`), `use-expand-all.ts` deleted.
5. Child-row slots: `actioned` (own checkbox and ⋯), `lead`, `titleNode`; Logistics crew rows use them (a crew call ticked alone takes the crew bulk verbs).
6. P6: `editAsPrimary` on `DetailHeader`, on for People records (the asset page already passes Edit as its primary).
7. Finance hub `+ New ▾` through `ListPage`'s menu primary (`buildFinanceNewMenu`); Timesheets totals are `ListPage`'s single footer line.
8. Overbookings "Open n jobs": left as is.
9. Tightening: `maintenanceViewCsv`, `clientsCsv`, `suppliersCsv` take money visibility as a REQUIRED argument; no default derived from rows.

## Gates (Node 24, TZ=UTC, `--maxWorkers=2`)

| Gate | Result |
|---|---|
| `tsc --noEmit` | clean |
| `pnpm lint` | 0 errors (warnings only, unchanged class) |
| complexity ratchet | 631 (baseline 631 = main's; was 641 after the merges, brought back by extractions in line-row, detail-header, tab-strip, bulk-equipment, kit and location builders, the add bar toast and Logistics) |
| any ratchet | 76 (main 78); baseline lowered to 76 |
| date-format ratchet | 42 (baseline 42); three new inline locale calls moved to the org format config |
| knip ratchet | 389 (main 390); baseline lowered to 389; unused `src/lib/job-identity.ts` removed |
| depcruise ratchet | 0 circular, OK |
| xtenant-bycuid ratchet | 0 = baseline, OK |
| `api:registry:check`, `api:docs:check`, `api:mcp:check` | all current; no stable field dropped |
| collect ratchet | **FAILS**: hazard count 0 (OK) and unregistered markers 33 (OK, `assetsMixed.ts` registered in `docs/exceptions.md`), but the full non-test `.collect()` count is 705 vs main's 689 |
| `pnpm test -- --maxWorkers=2` | 1150 files passed, 1 skipped; 12004 tests passed, 1 skipped, 0 failed |

### The collect ratchet needs an owner call

16 new `.collect()` calls arrived with the lanes: `assetsMixed.ts` 5 (the registry's server-side filter / sort / paginate over the org set, same as the existing
`assets.listPage`; registered), kit member writes and undo 5, line item writes 3, project retime 2, `warehouseDetail` 1. The write-path ones read a bounded child set that the
write must see in full (a `.take()` would silently skip rows), so none was converted and the baseline was NOT raised. Either bump `.collect-ratchet-full-baseline` by a reviewed 16
or approve bounding the read sites.

## Other decisions worth a look

- Job page phone header: the in-page compact head wins; the shell top bar is not used for the job page (one ⋯, not two).
- The wizard's group menu word is now `Ungroup (keep the lines)` (it follows the Equipment tab's builder); its confirm dialog still says Delete group.
- Crew child rows in Logistics have their own checkbox and ⋯; ticked alone they take the crew bulk verbs, ticked with services the service verbs win.
- Browser-side client / supplier CSV export passes `rows.some(...)` for money (the rows are the user's own session read, already redacted); server exports pass `callerSeesJobCost()`.
