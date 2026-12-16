/**
 * On-device copy of the app's last read results, so a page opened after the app
 * was fully closed (a cold PWA launch) shows what it showed last time straight
 * away, while the live data loads behind it and swaps in (FEATUREDOCS/54).
 *
 * The in-memory caches (the Convex query cache, `server-query-cache`,
 * `list-default-view`) make revisits instant within one run of the app; this is
 * the layer under them that survives a restart. Three kinds of entry:
 * - `c` a Convex query result (`useAuthedQuery`), keyed by function + args;
 * - `s` a server-action read result (`useServerQuery`), keyed by its queryKey;
 * - `d` a list's saved default view (`list-default-view`), keyed by its spec.
 *
 * Safety:
 * - SCOPED to one signed-in user + active org (the same `user:org` string as
 *   `server-query-cache`). Nothing is served until the scope is known, a stored
 *   copy is only served to the scope that wrote it, and any other scope wipes
 *   the device copy before it starts its own. Signing out wipes it.
 * - Bounded: entry count, per-entry and total size, and age (a week).
 * - Never shown as the final word: callers use it only until the live read
 *   lands, and `null` results are not kept (no "not found" flash on reopen).
 * - Fails soft: no IndexedDB (private mode, tests, SSR) means memory only.
 *
 * Reads are synchronous from memory (`readDeviceCache`), so the first render
 * after the copy loads can use it; subscribe with `subscribeDeviceReadCache`
 * (it fires when the scope changes or the copy finishes loading, not on writes).
 */

export type DeviceCacheKind = "c" | "s" | "d";

interface Entry {
  v: unknown;
  /** When it was written (ms). */
  t: number;
  /** Rough size in bytes (its JSON length). */
  n: number;
}

interface Backend {
  read(): Promise<{ scope: string | null; entries: Array<[string, Entry]> }>;
  write(scope: string, puts: Array<[string, Entry]>, deletes: string[]): Promise<void>;
  reset(scope: string | null): Promise<void>;
}

const MAX_ENTRIES = 300;
const MAX_ENTRY_BYTES = 256 * 1024;
const MAX_TOTAL_BYTES = 6 * 1024 * 1024;
const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_AGE_MS = 7 * DAY_MS;
const FLUSH_DELAY_MS = 1500;

const DB_NAME = "rvlt-read-cache";
const STORE = "entries";
const META_KEY = "meta";

let scope = "";
const mem = new Map<string, Entry>();
let total = 0;
const dirty = new Set<string>();
const listeners = new Set<() => void>();
let backend: Backend | null | undefined;
let flushTimer: ReturnType<typeof setTimeout> | undefined;
let chain: Promise<unknown> = Promise.resolve();

/** Run backend work strictly in call order, so a wipe can't be overtaken by an older write. */
function queue(work: () => Promise<unknown>): void {
  chain = chain.then(work, work).catch(() => undefined);
}

function notify(): void {
  for (const l of listeners) l();
}

function idbBackend(): Backend | null {
  if (typeof indexedDB === "undefined") return null;
  let db: Promise<IDBDatabase> | null = null;
  const open = () =>
    (db ??= new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(STORE);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    }));
  const tx = async (mode: IDBTransactionMode, fn: (s: IDBObjectStore) => void): Promise<void> => {
    const d = await open();
    await new Promise<void>((resolve, reject) => {
      const t = d.transaction(STORE, mode);
      fn(t.objectStore(STORE));
      t.oncomplete = () => resolve();
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error);
    });
  };
  return {
    async read() {
      let keys: IDBValidKey[] = [];
      let values: unknown[] = [];
      await tx("readonly", (s) => {
        const k = s.getAllKeys();
        const v = s.getAll();
        k.onsuccess = () => (keys = k.result);
        v.onsuccess = () => (values = v.result);
      });
      let stored: string | null = null;
      const entries: Array<[string, Entry]> = [];
      keys.forEach((key, i) => {
        if (key === META_KEY) stored = typeof values[i] === "string" ? (values[i] as string) : null;
        else if (typeof key === "string") entries.push([key, values[i] as Entry]);
      });
      return { scope: stored, entries };
    },
    write: (s, puts, deletes) =>
      tx("readwrite", (store) => {
        store.put(s, META_KEY);
        for (const [k, e] of puts) store.put(e, k);
        for (const k of deletes) store.delete(k);
      }),
    reset: (s) =>
      tx("readwrite", (store) => {
        store.clear();
        if (s !== null) store.put(s, META_KEY);
      }),
  };
}

function getBackend(): Backend | null {
  if (backend === undefined) {
    try {
      backend = idbBackend();
    } catch {
      backend = null;
    }
    if (backend && typeof window !== "undefined") {
      // Save what's pending when the app goes to the background (iOS may then close it).
      window.addEventListener("pagehide", flushDeviceReadCache);
      document.addEventListener("visibilitychange", () => {
        if (document.hidden) flushDeviceReadCache();
      });
    }
  }
  return backend;
}

function userOf(s: string): string {
  return s.split(":")[0] ?? "";
}

function sizeOf(v: unknown): number {
  try {
    return JSON.stringify(v, (_k, x: unknown) => (typeof x === "bigint" ? x.toString() : x))?.length ?? 0;
  } catch {
    return Infinity;
  }
}

function drop(k: string): void {
  const e = mem.get(k);
  if (!e) return;
  total -= e.n;
  mem.delete(k);
}

function put(k: string, e: Entry): void {
  drop(k);
  mem.set(k, e);
  total += e.n;
}

/** Oldest written first (Map order), until within the count and size bounds. */
function prune(): void {
  while (mem.size > MAX_ENTRIES || total > MAX_TOTAL_BYTES) {
    const oldest = mem.keys().next().value;
    if (oldest === undefined) return;
    drop(oldest);
    dirty.add(oldest);
  }
}

function load(b: Backend, forScope: string): void {
  queue(async () => {
    const { scope: stored, entries } = await b.read();
    if (scope !== forScope) return;
    if (stored !== forScope) {
      // Another user's or org's copy (or none): never served, wiped first.
      await b.reset(forScope);
      return;
    }
    const fresh = Date.now() - MAX_AGE_MS;
    // Loaded entries go first (oldest first); anything written since this run started
    // is newer, so it keeps its value and goes after them.
    const newer = [...mem];
    const newerKeys = new Set(mem.keys());
    mem.clear();
    total = 0;
    entries
      .filter(([k, e]) => e && typeof e.t === "number" && e.t >= fresh && !newerKeys.has(k))
      .sort((a, b2) => a[1].t - b2[1].t)
      .forEach(([k, e]) => put(k, e));
    for (const [k, e] of newer) put(k, e);
    prune();
    notify();
  });
}

/**
 * The signed-in user + active org (`user:org`), set with the server-read scope.
 * `""` = not known yet; a scope with no user (signed out) wipes the device copy.
 */
export function setDeviceCacheScope(next: string): void {
  if (next === scope) return;
  scope = next;
  mem.clear();
  total = 0;
  dirty.clear();
  notify();
  if (!next) return;
  const b = getBackend();
  if (!b) return;
  if (!userOf(next)) queue(() => b.reset(null));
  else load(b, next);
}

/** Sign-out: forget everything, here and on the device. */
export function clearDeviceReadCache(): void {
  setDeviceCacheScope("");
  const b = getBackend();
  if (b) queue(() => b.reset(null));
}

export function subscribeDeviceReadCache(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The saved result for `key` under the current scope, or undefined. Same object until rewritten. */
export function readDeviceCache<T = unknown>(kind: DeviceCacheKind, key: string): T | undefined {
  if (!userOf(scope)) return undefined;
  return mem.get(`${kind}:${key}`)?.v as T | undefined;
}

/**
 * Save a result fetched under `forScope` (dropped if the scope has moved on).
 * `null`/`undefined` forgets the key. Written to the device shortly after.
 */
export function writeDeviceCache(kind: DeviceCacheKind, key: string, value: unknown, forScope: string = scope): void {
  if (!userOf(scope) || forScope !== scope) return;
  const k = `${kind}:${key}`;
  const n = value === null || value === undefined ? Infinity : sizeOf(value);
  if (n > MAX_ENTRY_BYTES) {
    if (!mem.has(k)) return;
    drop(k);
  } else {
    put(k, { v: value, t: Date.now(), n });
  }
  dirty.add(k);
  prune();
  if (flushTimer === undefined && getBackend()) {
    flushTimer = setTimeout(flushDeviceReadCache, FLUSH_DELAY_MS);
  }
}

/** Write pending changes to the device now. */
export function flushDeviceReadCache(): void {
  if (flushTimer !== undefined) clearTimeout(flushTimer);
  flushTimer = undefined;
  const b = getBackend();
  if (!b || !userOf(scope) || dirty.size === 0) return;
  const forScope = scope;
  const puts: Array<[string, Entry]> = [];
  const deletes: string[] = [];
  for (const k of dirty) {
    const e = mem.get(k);
    if (e) puts.push([k, e]);
    else deletes.push(k);
  }
  dirty.clear();
  queue(() => b.write(forScope, puts, deletes));
}

/** Test-only: swap the device backend (null = memory only) and reset all state. */
export function resetDeviceReadCacheForTests(next: Backend | null = null): void {
  if (flushTimer !== undefined) clearTimeout(flushTimer);
  flushTimer = undefined;
  scope = "";
  mem.clear();
  total = 0;
  dirty.clear();
  listeners.clear();
  backend = next;
  chain = Promise.resolve();
}

/** Test-only: wait for queued device work to finish. */
export function deviceReadCacheIdleForTests(): Promise<unknown> {
  return chain;
}

export type { Backend as DeviceReadCacheBackendForTests };
