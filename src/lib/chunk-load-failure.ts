/**
 * A tab left open across a deploy still holds the OLD build's chunk names; the new container no longer serves them,
 * so the next lazy import 404s and rejects with a ChunkLoadError that no React error boundary ever sees (it is an
 * unhandled promise rejection). The page then sits on its loading skeleton until someone refreshes by hand.
 * The fix is to do that refresh for them, ONCE per window, so a genuinely broken chunk can never loop the page.
 */
const CHUNK_FAILURE = /Failed to load chunk|Loading chunk [\w./-]+ failed|Failed to fetch dynamically imported module|Importing a module script failed/i;

/** Whether a thrown value / rejection reason is a failed chunk load (webpack, Turbopack or a native dynamic import). */
export function isChunkLoadFailure(reason: unknown): boolean {
  if (!reason || typeof reason !== "object") return typeof reason === "string" && CHUNK_FAILURE.test(reason);
  const r = reason as { name?: unknown; message?: unknown };
  return r.name === "ChunkLoadError" || (typeof r.message === "string" && CHUNK_FAILURE.test(r.message));
}

/** One reload per window: a second failure inside it means the chunk is really broken, so leave the page be. */
export const CHUNK_RELOAD_WINDOW_MS = 60_000;

export function shouldReloadForChunk(lastReloadAt: number | null, now: number): boolean {
  return lastReloadAt == null || !Number.isFinite(lastReloadAt) || now - lastReloadAt > CHUNK_RELOAD_WINDOW_MS;
}

const KEY = "flow:chunk-reload-at";

/** Reload the page for a chunk failure if the window allows; true when it did. Storage errors fail closed (no reload). */
export function reloadForChunkFailure(): boolean {
  try {
    const raw = window.sessionStorage.getItem(KEY);
    const now = Date.now();
    if (!shouldReloadForChunk(raw == null ? null : Number(raw), now)) return false;
    window.sessionStorage.setItem(KEY, String(now));
  } catch {
    return false;
  }
  window.location.reload();
  return true;
}
