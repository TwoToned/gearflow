"use client";

import { Button } from "@/components/ui/button";
import { useCloseCamera } from "@/components/scanner/camera-close";

/**
 * The live panel for a list page whose scan becomes its search (the Assets list): how many rows the scanned tag
 * matches, the first few tags, and `Show them`, which closes the camera onto the filtered list.
 */
export function ScanFindPanel({ query, loading, count, first }: { query: string | undefined; loading: boolean; count: number; first: string[] }) {
  const close = useCloseCamera();
  if (!query) return <p className="px-4 py-4 text-[14px] text-muted">Point at a tag. The list filters to it while the camera keeps scanning.</p>;
  return (
    <div className="flex flex-col gap-3 px-4 py-3" aria-live="polite">
      <p className="text-[14px] text-ink">
        {loading ? <>Searching for <span className="font-mono">{query}</span>…</> : <>{count === 0 ? "Nothing" : count === 1 ? "1 asset" : `${count} assets`} match <span className="font-mono">{query}</span></>}
      </p>
      {!loading && first.length > 0 ? <p className="font-mono text-caption text-muted">{first.join(" · ")}</p> : null}
      <Button type="button" size="lg" className="min-h-12 w-full" onClick={close}>{!loading && count === 0 ? "Close" : "Show them"}</Button>
    </div>
  );
}
