"use client";

import * as React from "react";
import { X } from "lucide-react";

import { api } from "../../../convex/_generated/api";
import { Input } from "@/components/ui/input";
import { useAuthedQuery } from "@/hooks/use-authed-query";
import {
  addContent, removeContent, searchContents, setContentQuantity,
  type ContentCandidate, type ContentItem,
} from "@/lib/kit-contents";

/** What the two availability reads return, as picker candidates (a model's name says what the thing is). */
function useCandidates(orgId: string | undefined, enabled: boolean): ContentCandidate[] | undefined {
  const assets = useAuthedQuery(api.kits.availableAssets, enabled && orgId ? { orgId } : "skip");
  const bulk = useAuthedQuery(api.kits.availableBulkAssets, enabled && orgId ? { orgId } : "skip");
  return React.useMemo(() => {
    if (!assets || !bulk) return undefined;
    return [
      ...assets.map((a): ContentCandidate => ({ kind: "asset", id: a.id, tag: a.assetTag, label: a.model?.name ?? a.assetTag })),
      ...bulk.map((b): ContentCandidate => ({ kind: "bulk", id: b.id, tag: b.assetTag, label: b.model?.name ?? b.assetTag, available: b.availableQuantity ?? 0 })),
    ];
  }, [assets, bulk]);
}

/**
 * The kit sheet's Contents section (create): search an asset or bulk stock, Enter adds the top result, a bulk row gets a
 * quantity, and each row has a remove. The rows are saved WITH the kit in one all-or-nothing write
 * (`kitWrites.createWithContentsNative`); nothing is held until Create.
 */
export function KitContentsField({ orgId, enabled, items, onChange }: {
  orgId: string | undefined;
  enabled: boolean;
  items: ContentItem[];
  onChange: (items: ContentItem[]) => void;
}) {
  const candidates = useCandidates(orgId, enabled);
  const [query, setQuery] = React.useState("");
  const results = searchContents(candidates ?? [], items, query);
  const add = (c: ContentCandidate) => {
    onChange(addContent(items, c));
    setQuery("");
  };
  return (
    <div className="space-y-2">
      <Input
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          // Enter adds the top result and never submits the sheet.
          if (e.key === "Enter") {
            e.preventDefault();
            if (results[0]) add(results[0]);
          }
        }}
        placeholder="Search: beltpack, receiver, antenna…"
        aria-label="Add to the kit"
        autoComplete="off"
      />
      {query.trim() && candidates && results.length === 0 ? <p className="text-caption text-muted">Nothing available matches “{query.trim()}”.</p> : null}
      {results.length > 0 ? (
        <ul role="listbox" aria-label="Matches" className="divide-y divide-line rounded-[var(--r)] border border-line">
          {results.map((c, i) => (
            <li key={`${c.kind}:${c.id}`} role="option" aria-selected={i === 0}>
              <button type="button" onClick={() => add(c)} className="flex min-h-11 w-full items-center gap-3 px-3 text-left hover:bg-paper-2">
                <span className="w-24 shrink-0 truncate font-mono text-caption text-muted">{c.tag}</span>
                <span className="min-w-0 flex-1 truncate text-ui-text text-ink">{c.label}</span>
                {c.kind === "bulk" ? <span className="shrink-0 text-caption text-muted">{c.available} available</span> : null}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {items.length > 0 ? (
        <ul className="divide-y divide-line rounded-[var(--r)] border border-line">
          {items.map((it) => (
            <li key={`${it.kind}:${it.id}`} className="flex min-h-11 items-center gap-3 px-3">
              <span className="w-24 shrink-0 truncate font-mono text-caption text-muted">{it.tag}</span>
              <span className="min-w-0 flex-1 truncate text-ui-text text-ink">{it.label}</span>
              {it.kind === "bulk" ? (
                <Input
                  type="number"
                  min={1}
                  max={it.available}
                  value={it.quantity}
                  aria-label={`Quantity of ${it.tag}`}
                  className="w-20"
                  onChange={(e) => onChange(setContentQuantity(items, it.kind, it.id, Number(e.target.value)))}
                />
              ) : (
                <span className="shrink-0 text-caption text-muted">1 unit</span>
              )}
              <button type="button" aria-label={`Remove ${it.tag}`} onClick={() => onChange(removeContent(items, it.kind, it.id))} className="flex size-8 shrink-0 items-center justify-center rounded-[var(--r)] text-muted hover:text-ink">
                <X aria-hidden="true" className="size-4" />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
