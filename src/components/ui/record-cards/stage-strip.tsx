import { cn } from "@/lib/utils";

/**
 * The kit's stage strip: a record's stages as a row of short bars, each with its word and its value under it
 * (`Quoted $337.15 · Accepted waiting · Invoiced $0.00 · Paid $0.00`). The current stage is ringed (red when it is
 * the problem), a done stage fills, and a bar can fill part-way (a part-paid job). Two per row on a phone, all in one
 * row on desktop. The steps are derived by the caller (`financeLedger`); this only draws them.
 */
export interface StageStep {
  key: string;
  label: string;
  /** The figure or word on the step's right (`$337.15`, `waiting`). */
  value?: string;
  state: "done" | "current" | "todo";
  /** How full the bar is, 0-100. */
  fill: number;
  problem?: boolean;
}

const COLS: Record<number, string> = { 2: "md:grid-cols-2", 3: "md:grid-cols-3", 4: "md:grid-cols-4", 5: "md:grid-cols-5" };

const LABEL_TONE = { current: "font-semibold text-ink", done: "text-ink-2", todo: "text-muted" } as const;

function valueTone(s: StageStep): string {
  if (s.problem) return "text-red-text";
  return s.state === "todo" ? "text-muted" : "text-ink";
}

function Stage({ s }: { s: StageStep }) {
  const current = s.state === "current";
  return (
    <li className="flex min-w-0 flex-col gap-1.5" aria-current={current ? "step" : undefined}>
      <span
        aria-hidden="true"
        className={cn("block h-1 w-full overflow-hidden rounded-full bg-line", current && "ring-[1.5px] ring-offset-2 ring-offset-card", current && (s.problem ? "ring-t-out" : "ring-warn"))}
      >
        <span className={cn("block h-full rounded-full", s.problem ? "bg-t-out" : "bg-ok")} style={{ width: `${s.fill}%` }} />
      </span>
      <span className="flex items-baseline justify-between gap-2 text-caption">
        <span className={LABEL_TONE[s.state]}>{s.label}</span>
        {s.value ? <span className={cn("truncate tabular-nums", valueTone(s))}>{s.value}</span> : null}
      </span>
    </li>
  );
}

export function StageStrip({ steps, label }: { steps: StageStep[]; label: string }) {
  return (
    <ol className={cn("grid grid-cols-2 gap-x-4 gap-y-2.5 md:gap-2", COLS[steps.length] ?? "md:grid-flow-col")} aria-label={label}>
      {steps.map((s) => (
        <Stage key={s.key} s={s} />
      ))}
    </ol>
  );
}
