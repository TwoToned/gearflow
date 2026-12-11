"use client";

import * as React from "react";
import Link from "next/link";
import { ChevronDown, ChevronLeft, ExternalLink, Lock } from "lucide-react";
import { ActionMenu } from "@/components/ui/action-menu";
import { Button } from "@/components/ui/button";
import { StatusWord } from "@/components/ui/status-word";
import { useIsMobile } from "@/hooks/use-mobile";
import { useOwnPhoneHead, usePhoneHeader } from "@/components/layout/shell-header";
import type { ActionMenuSpec, StatusValue } from "@/lib/primitives/types";
import { cn } from "@/lib/utils";

/**
 * `DetailHeader` (spec §5.9 as amended by D92, built to §6b's calm header):
 * title · status word · a small lock glyph with its menu; a meta line; one
 * primary, `Documents ▾`, `Edit`, ⋯; a thin progress line; and ONE quiet strip
 * slot for a non-live version. No chips: the version lives in ⋯ and under `V`,
 * the lock is the glyph, not a banner. The warehouse variant swaps the meta
 * line for the packer's facts.
 */
interface DetailHeaderStep {
  key: string;
  label: string;
}

interface PackerFacts {
  loadsOut?: string;
  truck?: string;
  packing?: string[];
}

export interface DetailHeaderProps {
  title: string;
  status: StatusValue;
  /**
   * The pricing-lock glyph. `label` titles the menu (`Pricing locked · Jayden ·
   * Thu 6 Nov`); `summary` says what is read-only: the menu header (the glyph's tooltip is the label).
   */
  lock?: { label: string; summary: string; menu: ActionMenuSpec };
  /** Job variant: number · client · dates · days, joined with a middle dot. */
  meta?: React.ReactNode[];
  /** Warehouse variant: a back chevron before the title (`‹ The floor`). */
  back?: { href: string; label: string };
  /** Warehouse variant: the job number, mono, before the title. */
  number?: string;
  /** Warehouse variant: a visible line button before `Documents ▾` (`View job ↗`). */
  link?: { label: string; onSelect: () => void };
  /** Warehouse variant: the packer's facts replace the meta line. */
  variant?: "job" | "warehouse";
  packerFacts?: PackerFacts;
  /**
   * The one primary, e.g. `Advance to Prep`. Absent at the end of the pipeline. `quiet` renders it as the outline
   * line button instead of red, for a page whose body already shows the screen's one red verb (the job Overview's
   * Now card).
   */
  primary?: { label: string; onSelect: () => void | Promise<void>; disabled?: boolean; quiet?: boolean };
  documents?: ActionMenuSpec;
  /** Told when `Documents ▾` opens or closes, so a caller can fetch entries
   *  lazily (the job page's label lists load only once the menu is opened). */
  onDocumentsOpenChange?: (open: boolean) => void;
  /**
   * Phone only (§6b): the primary leaves the action row and renders full-width
   * BELOW the progress line, under the one current label. Desktop is unchanged.
   */
  phonePrimaryBelowProgress?: boolean;
  onEdit?: () => void;
  /** P6: `Edit` is the red primary button (People records), not the quiet line button. Ignored when a `primary` is given. */
  editAsPrimary?: boolean;
  menu?: ActionMenuSpec;
  /**
   * The record's phone identity line (`Reserved · Martin MAC Aura XB · LX-02`). Giving one publishes it AND this
   * header's ⋯ to the shell's phone header (`usePhoneHeader`), and the row's own ⋯ hides on a phone: one ⋯, not two.
   */
  phoneIdentity?: string;
  /** The page publishes this ⋯ to the phone header (`usePhoneHeader`), so the row's own ⋯ is hidden on a phone: one ⋯, not two. */
  menuInShellOnPhone?: boolean;
  /** Thin progress line: done = ink, current = red, upcoming = hairline. */
  progress?: {
    steps: DetailHeaderStep[];
    currentIndex: number;
    /** Sub-status under a two-status stage (`Quote · quoted`). */
    subLabel?: string;
    /** e.g. a `Set status ▾` text link, rendered under the line. */
    action?: React.ReactNode;
  };
  /**
   * Opt-in compact phone header (job page, §6b + prototype `.phonehead`): back
   * chevron, title, ONE meta line and a single ⋯ top right. The inline
   * Documents / Edit / primary-in-row buttons are dropped on a phone (their
   * entries live in `phone.menu`); the progress line, a below-progress primary
   * and the strip still follow. Desktop is unchanged.
   */
  phone?: {
    backHref: string;
    backLabel: string;
    summary: string;
    menu: ActionMenuSpec;
    /** Rendered right under the compact head (the tab pills). */
    tabs?: React.ReactNode;
    /** Progress line + primary show only when true (the Overview tab), under `tabs`. */
    showProgress: boolean;
  };
  /** The one quiet strip, only when it matters (a viewed non-live version). */
  strip?: React.ReactNode;
  /** A small picture left of the title (the asset page's 46px thumbnail). */
  leading?: React.ReactNode;
  className?: string;
}

function LockGlyph({ lock }: { lock: NonNullable<DetailHeaderProps["lock"]> }) {
  return (
    <ActionMenu
      spec={lock.menu}
      label={lock.label}
      header={lock.summary}
      trigger={
        <button
          type="button"
          aria-label={lock.label}
          title={lock.label}
          className="inline-flex size-[22px] items-center justify-center rounded-full border border-line-2 text-muted hover:border-control-line hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red [@media(pointer:coarse)]:size-11"
        >
          <Lock className="size-[11px]" aria-hidden="true" />
        </button>
      }
    />
  );
}

function PackerFactsLine({ facts }: { facts: PackerFacts }) {
  const parts = [
    facts.loadsOut ? `Loads out ${facts.loadsOut}` : null,
    facts.truck ?? null, // already a phrase (`Truck 11 Nov 06:30 · Van 2`, `Client collects 11 Nov`), see truckLine
    facts.packing?.length ? `Packing ${facts.packing.join(", ")}` : null,
  ].filter((p): p is string => !!p);
  return <MetaLine parts={parts} />;
}

function MetaLine({ parts }: { parts: React.ReactNode[] }) {
  return (
    <div className="mt-1 flex flex-wrap items-center gap-x-2 text-table-cell text-muted">
      {parts.map((p, i) => (
        <React.Fragment key={i}>
          {i > 0 && <span aria-hidden="true">·</span>}
          <span>{p}</span>
        </React.Fragment>
      ))}
    </div>
  );
}

type StepState = "done" | "current" | "upcoming";

const STEP_BAR: Record<StepState, string> = { done: "bg-ink-2", current: "bg-red", upcoming: "bg-line-2" };

function ProgressStep({ step, state, subLabel }: { step: DetailHeaderStep; state: StepState; subLabel?: string }) {
  return (
    <li
      data-state={state}
      aria-current={state === "current" ? "step" : undefined}
      // Phone: no per-step labels; the current one shows once, full width, under the line (§6b).
      className="min-w-0 flex-1 max-md:[&>span]:hidden"
    >
      <i className={cn("mb-1.5 block h-[3px] rounded-sm", STEP_BAR[state])} />
      <span className={cn("block truncate text-badge", state === "current" ? "font-semibold text-ink" : "text-faint")}>
        {step.label}
        {state === "current" && subLabel ? ` · ${subLabel}` : ""}
      </span>
    </li>
  );
}

function Progress({ progress }: { progress: NonNullable<DetailHeaderProps["progress"]> }) {
  const { steps, currentIndex, subLabel, action } = progress;
  const stateOf = (i: number): StepState => (i < currentIndex ? "done" : i === currentIndex ? "current" : "upcoming");
  return (
    <div>
      <ol className="flex gap-1" aria-label="Progress">
        {steps.map((s, i) => (
          <ProgressStep key={s.key} step={s} state={stateOf(i)} subLabel={subLabel} />
        ))}
      </ol>
      {/* Phone: the current label once, not squeezed into a one-eighth segment. */}
      {steps[currentIndex] ? (
        <p aria-hidden="true" data-slot="progress-current" className="mt-0.5 text-badge font-semibold text-ink md:hidden">
          {steps[currentIndex].label}
          {subLabel ? ` · ${subLabel}` : ""}
        </p>
      ) : null}
      {action ? <div className="mt-1.5 flex justify-end">{action}</div> : null}
    </div>
  );
}

function TitleBlock({
  title,
  status,
  lock,
  meta,
  variant,
  packerFacts,
  back,
  number,
}: Pick<DetailHeaderProps, "title" | "status" | "lock" | "meta" | "variant" | "packerFacts" | "back" | "number">) {
  const facts = variant === "warehouse" && packerFacts ? <PackerFactsLine facts={packerFacts} /> : null;
  return (
    <div className="min-w-0 flex-1 basis-80">
      <div className="flex flex-wrap items-center gap-2.5">
        {back ? (
          <Link href={back.href} aria-label={`Back to ${back.label}`} title={back.label} className="inline-flex size-8 items-center justify-center rounded-full text-muted hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red">
            <ChevronLeft className="size-5" aria-hidden="true" />
          </Link>
        ) : null}
        {number ? <span className="t-mono text-table-cell text-muted">{number}</span> : null}
        <h1 className="t-page-title text-ink">{title}</h1>
        <StatusWord status={status} />
        {lock ? <LockGlyph lock={lock} /> : null}
      </div>
      {facts ?? (meta?.length ? <MetaLine parts={meta} /> : null)}
    </div>
  );
}

function PrimaryButton({ primary, className }: { primary: NonNullable<DetailHeaderProps["primary"]>; className?: string }) {
  return (
    <Button size="sm" variant={primary.quiet ? "line" : "primary"} className={className} disabled={primary.disabled} onClick={() => void primary.onSelect()}>
      {primary.label}
    </Button>
  );
}

function ActionRow({
  primary,
  documents,
  onDocumentsOpenChange,
  onEdit,
  editAsPrimary,
  menu,
  menuInShellOnPhone,
  link,
}: Pick<DetailHeaderProps, "primary" | "documents" | "onDocumentsOpenChange" | "onEdit" | "editAsPrimary" | "menu" | "menuInShellOnPhone" | "link">) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      {primary ? <PrimaryButton primary={primary} /> : null}
      {link ? (
        <Button type="button" size="sm" variant="line" onClick={link.onSelect}>
          {link.label}
          <ExternalLink className="size-3" aria-hidden="true" />
        </Button>
      ) : null}
      {documents?.items.length ? (
        <ActionMenu
          spec={documents}
          label="Documents"
          onOpenChange={onDocumentsOpenChange}
          trigger={
            <Button type="button" size="sm" variant="line">
              Documents
              <ChevronDown className="size-3" aria-hidden="true" />
            </Button>
          }
        />
      ) : null}
      {onEdit ? (
        <Button type="button" size="sm" variant={editAsPrimary && !primary ? "primary" : "line"} onClick={onEdit}>
          Edit
        </Button>
      ) : null}
      {menu ? <ActionMenu spec={menu} label="More actions" className={menuInShellOnPhone ? "max-md:hidden" : undefined} /> : null}
    </div>
  );
}

function PhoneHead({ title, lock, phone }: Pick<DetailHeaderProps, "title" | "lock"> & { phone: NonNullable<DetailHeaderProps["phone"]> }) {
  return (
    <div className="flex items-center gap-1 [@media(pointer:coarse)]:min-h-11">
      <Link
        href={phone.backHref}
        aria-label={phone.backLabel}
        className="inline-flex size-10 shrink-0 items-center justify-center rounded-full text-ink hover:bg-elev focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red"
      >
        <ChevronLeft className="size-5" aria-hidden="true" />
      </Link>
      <div className="min-w-0 flex-1">
        <h1 className="truncate font-display text-base font-extrabold leading-tight text-ink">{title}</h1>
        <p data-slot="phone-summary" className="truncate text-badge text-muted">{phone.summary}</p>
      </div>
      {lock ? <LockGlyph lock={lock} /> : null}
      <ActionMenu spec={phone.menu} label="More actions" />
    </div>
  );
}

/** A page-owned phone head replaces the shell's top bar, so it clears the status bar itself (inline env(), per CLAUDE.md). */
const SAFE_TOP: React.CSSProperties = { paddingTop: "env(safe-area-inset-top, 0px)" };

/** The compact phone header has no action row, so the primary is always full-width under the progress line. */
function PhoneHeader({
  phone, progress, strip, className, title, lock, primary,
}: Pick<DetailHeaderProps, "progress" | "strip" | "className" | "title" | "lock" | "primary"> & {
  phone: NonNullable<DetailHeaderProps["phone"]>;
}) {
  return (
    <header className={cn("flex flex-col gap-3", className)} style={SAFE_TOP}>
      <PhoneHead title={title} lock={lock} phone={phone} />
      {strip ? <div className="flex flex-wrap items-center gap-3 rounded-[12px] bg-paper-2 px-3.5 py-2.5 text-table-cell text-ink-2">{strip}</div> : null}
      {phone.tabs}
      {phone.showProgress && progress ? <Progress progress={progress} /> : null}
      {phone.showProgress && primary ? <PrimaryButton primary={primary} className="h-11 w-full" /> : null}
    </header>
  );
}

/**
 * The warehouse job's phone head (prototype `.phonehead`, J27): one 56px row, `‹`, the title over a mono number ·
 * status word · truck line, and ONE ⋯. Documents ▾ and View job fold into that ⋯ (the page menu), so nothing
 * the desktop header offers is lost.
 */
function phoneFactsLine(f: PackerFacts | undefined): string | undefined {
  if (f?.truck) return f.truck;
  return f?.loadsOut ? `Loads out ${f.loadsOut}` : undefined;
}

/** The page menu with Documents folded in (a phone head has one ⋯); the page's own keys win. */
function mergeMenus(menu: ActionMenuSpec | undefined, documents: ActionMenuSpec | undefined): ActionMenuSpec {
  const own = menu?.items ?? [];
  return { items: [...own, ...(documents?.items ?? []).filter((d) => !own.some((m) => m.key === d.key))] };
}

function WarehousePhoneHead({
  title, status, number, back, packerFacts, documents, menu,
}: Pick<DetailHeaderProps, "title" | "status" | "number" | "back" | "packerFacts" | "documents" | "menu">) {
  const truck = phoneFactsLine(packerFacts);
  const merged = mergeMenus(menu, documents);
  return (
    <header data-slot="phone-head" className="-mx-4 -mt-4 flex items-center gap-2 border-b border-line pr-2 pl-1" style={{ ...SAFE_TOP, minHeight: "calc(3.5rem + env(safe-area-inset-top, 0px))" }}>
      {back ? (
        <Link href={back.href} aria-label={`Back to ${back.label}`} className="inline-flex size-11 shrink-0 items-center justify-center rounded-full text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red">
          <ChevronLeft className="size-5" aria-hidden="true" />
        </Link>
      ) : null}
      <div className="min-w-0 flex-1">
        <h1 className="truncate font-display text-[16px] font-extrabold leading-tight text-ink">{title}</h1>
        <div className="flex items-center gap-1.5 truncate text-badge text-muted">
          {number ? <span className="t-mono">{number.replace(/^#/, "")}</span> : null}
          <span aria-hidden="true">{number ? "·" : null}</span>
          <StatusWord status={status} className="text-badge" />
          {truck ? <><span aria-hidden="true">·</span><span className="truncate">{truck}</span></> : null}
        </div>
      </div>
      {merged.items.length ? <ActionMenu spec={merged} label="Page actions" /> : null}
    </header>
  );
}

/** The phone-only heads: the job's compact head (`phone`) or the warehouse job's head; null = the standard header. */
function phoneHeadFor(p: Pick<DetailHeaderProps, "phone" | "variant" | "progress" | "strip" | "className">, rest: Omit<DetailHeaderProps, "phone" | "variant" | "progress" | "strip" | "className">): React.ReactElement | null {
  if (p.phone) return <PhoneHeader phone={p.phone} progress={p.progress} strip={p.strip} className={p.className} title={rest.title} lock={rest.lock} primary={rest.primary} />;
  return p.variant === "warehouse" ? <WarehousePhoneHead {...rest} /> : null;
}

export function DetailHeader({ progress, strip, className, variant = "job", phonePrimaryBelowProgress, phoneIdentity, phone, leading, ...rest }: DetailHeaderProps) {
  const isMobile = useIsMobile();
  // A record publishes its identity line + ⋯ to the shell's top bar; the job page instead owns an in-page
  // compact head (`phone`), which carries its own ⋯, so it publishes nothing (one ⋯, not two).
  usePhoneHeader({ identity: phoneIdentity, menu: phoneIdentity === undefined ? undefined : rest.menu });
  const phoneHead = isMobile ? phoneHeadFor({ phone, variant, progress, strip, className }, rest) : null;
  // The in-page phone head IS the phone's top row, so the shell's top bar stands down (one head, not two).
  useOwnPhoneHead(phoneHead !== null);
  if (phoneHead) return phoneHead;
  const primaryBelow = !!(phonePrimaryBelowProgress && isMobile && rest.primary);
  return <StandardHeader {...rest} variant={variant} leading={leading} progress={progress} strip={strip} className={className} primaryBelow={primaryBelow} menuInShell={rest.menuInShellOnPhone || phoneIdentity !== undefined} />;
}

type StandardHeaderProps = Omit<DetailHeaderProps, "phone" | "phoneIdentity" | "phonePrimaryBelowProgress"> & { primaryBelow: boolean; menuInShell: boolean };

/** The standard header: title block and action row, then the progress line, a below-progress primary and the strip. */
function StandardHeader({ leading, progress, strip, className, variant, primaryBelow, menuInShell, ...rest }: StandardHeaderProps) {
  return (
    <header className={cn("flex flex-col gap-3", className)}>
      <div className="flex flex-wrap items-start gap-4">
        {leading}
        <TitleBlock {...rest} variant={variant} />
        <ActionRow {...rest} menuInShellOnPhone={menuInShell} primary={primaryBelow ? undefined : rest.primary} />
      </div>
      {progress ? <Progress progress={progress} /> : null}
      {primaryBelow ? <PrimaryButton primary={rest.primary!} className="h-11 w-full" /> : null}
      {strip ? <div className="flex flex-wrap items-center gap-3 rounded-[12px] bg-paper-2 px-3.5 py-2.5 text-table-cell text-ink-2">{strip}</div> : null}
    </header>
  );
}
