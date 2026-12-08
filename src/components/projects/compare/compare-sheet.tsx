"use client";

import { useMemo } from "react";
import { Sparkles } from "lucide-react";

import { Button } from "@/components/ui/button";
import { BottomSheet } from "@/components/ui/bottom-sheet";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { TooltipProvider } from "@/components/ui/tooltip";
import { useAuthedQuery } from "@/hooks/use-authed-query";
import { useIsMobile } from "@/hooks/use-mobile";
import { useCanDo } from "@/lib/use-permissions";
import { api } from "../../../../convex/_generated/api";
import {
  buildChangeSections,
  compareQueryArgs,
  money,
  planRowText,
  pluralize,
  internalRowText,
  resolveSideArg,
  shortLabel,
  signedMoney,
  sideDisplayLabel,
  type CompareData,
  type CompareRow,
} from "@/components/projects/compare/compare-model";
import type { CompareModeState, ProjectVersionSummary } from "@/components/projects/project-version-context";

/**
 * Compare (UX Phase 8, D20): a READ-ONLY right sheet (a 92% bottom sheet on a
 * phone) over the job page instead of a page mode that hid every tab. It
 * renders `versionsRead.compareVersions` as it is: the server aligns rows,
 * builds the money bridge and reports plan-field changes; nothing here diffs
 * again (R-3.1). The body is the prototype's (§7b.4): both side pickers (the
 * second may be a sent quote's snapshot, which has totals only), a one-line
 * bridge `$A → $B · +$Δ`, then plain Added / Removed / Changed / Services
 * groups (title, detail, signed amount) and a muted `Packing plan · n lines`
 * row (unpriced), with `Totals include services`, `Make vN live` (which hands
 * off to the ONE Make-live dialog) and `Close` in the footer. The clickable
 * bridge steps, All/Only-changes toggle and `n`/`p` stepper went with the
 * table they drove.
 *
 * The sheet is the one scroll container (D46).
 */

export interface CompareSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  projectId: string;
  orgId: string;
  compare: CompareModeState;
  versions: ProjectVersionSummary[];
  liveVersion: ProjectVersionSummary | null;
  onChangeCompare: (next: CompareModeState) => void;
  onMakeLive: (versionNumber: number) => void;
}

export function CompareSheet(props: CompareSheetProps) {
  const isMobile = useIsMobile();
  const { open, onOpenChange } = props;
  // `key` remounts the body when either side changes, so the stepper index and
  // the All/Changes default reset with the pair instead of via an effect.
  const body = <CompareSheetBody key={JSON.stringify(props.compare)} {...props} />;

  if (isMobile) {
    return (
      <BottomSheet open={open} onOpenChange={onOpenChange} title="What changed" className="max-h-[92dvh] gap-3 p-4">
        <div data-compare-sheet className="contents">
          {body}
        </div>
      </BottomSheet>
    );
  }
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent data-compare-sheet className="w-full max-w-3xl sm:max-w-3xl">
        <SheetHeader>
          <p className="t-overline text-muted">Compare · read only</p>
          <SheetTitle>What changed</SheetTitle>
          <SheetDescription>Nothing here changes the job.</SheetDescription>
        </SheetHeader>
        {body}
      </SheetContent>
    </Sheet>
  );
}

function VersionPicker({
  value,
  versions,
  liveVersion,
  onChange,
  label,
  otherSide,
}: {
  value: { kind: "version"; number: number | null };
  versions: ProjectVersionSummary[];
  liveVersion: ProjectVersionSummary | null;
  onChange: (next: { kind: "version"; number: number | null }) => void;
  label: string;
  /** The OTHER picker's side: a version cannot be compared with itself, so it is not offered here. */
  otherSide: CompareModeState["a"];
}) {
  const selectValue = value.number == null ? "live" : String(value.number);
  const taken = otherSide.kind === "version" ? (otherSide.number == null ? "live" : String(otherSide.number)) : undefined;
  return (
    <Select value={selectValue} onValueChange={(v) => onChange({ kind: "version", number: v === "live" ? null : Number(v) })}>
      <SelectTrigger aria-label={label} className="h-8 w-auto gap-1 border-line-2 bg-paper-2 px-2 text-caption">
        <SelectValue>{sideDisplayLabel(value, versions, liveVersion)}</SelectValue>
      </SelectTrigger>
      <SelectContent>
        {liveVersion && taken !== "live" && <SelectItem value="live">v{liveVersion.number} · Live</SelectItem>}
        {versions
          .filter((v) => !v.isLive && String(v.number) !== taken)
          .map((v) => (
            <SelectItem key={v.id} value={String(v.number)}>
              v{v.number}
              {v.label ? ` · ${v.label}` : ""}
            </SelectItem>
          ))}
      </SelectContent>
    </Select>
  );
}

function SidePickers({ data, compare, versions, liveVersion, onChangeCompare }: Pick<CompareSheetProps, "compare" | "versions" | "liveVersion" | "onChangeCompare"> & { data: CompareData }) {
  return (
    <div className="flex flex-wrap items-center gap-2 text-table-cell">
      {compare.a.kind === "version" ? (
        <VersionPicker label="Compare from" otherSide={compare.b} value={compare.a} versions={versions} liveVersion={liveVersion} onChange={(next) => onChangeCompare({ a: next, b: compare.b })} />
      ) : (
        <span className="font-semibold">{data.a.label}</span>
      )}
      <span aria-hidden className="text-muted">{"→"}</span>
      {compare.b.kind === "version" ? (
        <VersionPicker label="Compare to" otherSide={compare.a} value={compare.b} versions={versions} liveVersion={liveVersion} onChange={(next) => onChangeCompare({ a: compare.a, b: next })} />
      ) : (
        <span className="font-semibold">{data.b.label}</span>
      )}
    </div>
  );
}

/** `$21,910 → $23,880 · +$1,970`: the whole money story in one line (the server's bridge totals). */
function BridgeLine({ data }: { data: CompareData }) {
  const { totalA, totalB } = data.bridge;
  return (
    <p className="flex flex-wrap items-baseline gap-x-2 text-ui-text" data-testid="compare-bridge-line">
      <span className="font-mono tabular-nums">{money(totalA)}</span>
      <span aria-hidden className="text-muted">{"→"}</span>
      <b className="font-mono tabular-nums">{money(totalB)}</b>
      <span aria-hidden className="text-muted">·</span>
      <b className="font-mono tabular-nums">{signedMoney(totalB - totalA)}</b>
    </p>
  );
}

function ChangeList({ data, rows }: { data: CompareData; rows: CompareRow[] }) {
  const sections = useMemo(() => buildChangeSections(rows), [rows]);
  const planMoves = data.packingPlanLineCount ?? 0;
  const internalText = internalRowText(data.internalLineCount);
  if (sections.length === 0 && planMoves === 0 && !internalText) {
    return (
      <div className="rounded-[var(--r-lg)] border border-line bg-card p-4 text-caption text-muted">
        <b className="block text-ink">No differences</b>
        These two versions have the same lines and prices.
      </div>
    );
  }
  return (
    <div>
      {sections.map((section) => (
        <section key={section.key} aria-label={section.title}>
          <h3 className="pb-1 pt-4 text-ui-text font-semibold text-ink">
            {section.title}
            <span className="t-mono ml-1.5 font-medium text-faint">{section.entries.length}</span>
          </h3>
          {section.entries.map((e) => (
            <div key={e.key} className="flex items-baseline gap-3 border-t border-line py-2">
              <div className="min-w-0 flex-1">
                <div className="text-ui-text font-semibold">{e.title}</div>
                {e.detail && <div className="text-caption text-muted">{e.detail}</div>}
              </div>
              <span className="t-mono whitespace-nowrap">{e.amount === 0 ? "—" : signedMoney(e.amount)}</span>
            </div>
          ))}
        </section>
      ))}
      {planMoves > 0 && (
        <section aria-label="Packing plan">
          <h3 className="pb-1 pt-4 text-ui-text font-semibold text-ink">
            Packing plan<span className="t-mono ml-1.5 font-medium text-faint">{pluralize(planMoves, "line")}</span>
          </h3>
          <p className="border-t border-line py-2 text-caption text-muted">{planRowText(planMoves)}</p>
        </section>
      )}
      {internalText && (
        <section aria-label="Internal">
          <h3 className="pb-1 pt-4 text-ui-text font-semibold text-ink">
            Internal<span className="t-mono ml-1.5 font-medium text-faint">{internalText}</span>
          </h3>
          <p className="border-t border-line py-2 text-caption text-muted">Never billed to the client, so left out of the figures above.</p>
        </section>
      )}
    </div>
  );
}

function CompareBody({ data, rows }: { data: CompareData; rows: CompareRow[] }) {
  if (data.rows === null) {
    return (
      <div className="rounded-[var(--r-lg)] border border-line bg-card p-4 text-caption text-muted">
        Row-level breakdown isn&apos;t available for a sent snapshot: only the totals a sent quote froze are captured. The figures above are exact; there is nothing reliable to diff row by row.
      </div>
    );
  }
  return (
    <>
      <ChangeList data={data} rows={rows} />
      {data.planFieldChanges && data.planFieldChanges.length > 0 && (
        <p className="text-caption text-muted">Other plan changes (no money effect): {data.planFieldChanges.map((c) => c.field).join(", ")}.</p>
      )}
    </>
  );
}

function CompareSheetBody({ open, onOpenChange, projectId, orgId, compare, versions, liveVersion, onChangeCompare, onMakeLive }: CompareSheetProps) {
  const argA = resolveSideArg(compare.a, versions, liveVersion);
  const argB = resolveSideArg(compare.b, versions, liveVersion);
  const data = useAuthedQuery(api.versionsRead.compareVersions, compareQueryArgs(orgId, projectId, argA, argB));

  const allRows = useMemo<CompareRow[]>(() => (data?.rows as CompareRow[] | null) ?? [], [data]);

  // Only a real, non-live, captured version can be made live, and only by someone who may publish
  // (the same gate the Versions tab's `Make vN live…` uses).
  const canPublish = useCanDo("invoice", "publish");
  const bNumber = compare.b.kind === "version" ? compare.b.number : null;
  const bTarget = bNumber == null ? undefined : versions.find((v) => v.number === bNumber);
  const makeLiveNumber = canPublish && bTarget && !bTarget.isLive && bTarget.contentState === "ready" ? bTarget.number : null;
  const compareData = data as CompareData | undefined;

  return (
    <TooltipProvider>
      <div className="flex flex-col gap-3">
        {compareData ? (
          <>
            <SidePickers data={compareData} compare={compare} versions={versions} liveVersion={liveVersion} onChangeCompare={onChangeCompare} />
            <BridgeLine data={compareData} />
            <CompareBody data={compareData} rows={allRows} />
          </>
        ) : (
          <p className="text-table-cell text-muted">Loading comparison{"…"}</p>
        )}
        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line pt-3">
          <span className="mr-auto text-caption text-muted">Totals include services</span>
          {makeLiveNumber != null && compareData ? (
            <Button
              type="button"
              variant="line"
              onClick={() => {
                onOpenChange(false);
                onMakeLive(makeLiveNumber);
              }}
            >
              <Sparkles className="h-3.5 w-3.5" /> Make {shortLabel(compareData.b.label)} live
            </Button>
          ) : null}
          <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
            Close
          </Button>
        </div>
      </div>
    </TooltipProvider>
  );
}
