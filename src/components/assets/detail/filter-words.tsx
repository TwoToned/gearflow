"use client";

import { cn } from "@/lib/utils";

/** Words with the active one underlined (never a segmented control): the asset tabs' filters. */
export function FilterWords<K extends string>({ value, onChange, items }: { value: K; onChange: (k: K) => void; items: readonly (readonly [K, string])[] }) {
  return (
    <div className="flex gap-5" role="group" aria-label="Filter">
      {items.map(([k, label]) => (
        <button key={k} type="button" aria-pressed={value === k} onClick={() => onChange(k)}
          className={cn("min-h-11 border-b-2 pb-0.5 text-table-cell md:min-h-9", value === k ? "border-red font-semibold text-ink" : "border-transparent text-muted hover:text-ink")}>
          {label}
        </button>
      ))}
    </div>
  );
}

export const linkWord = "text-table-cell font-medium text-link hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red";
