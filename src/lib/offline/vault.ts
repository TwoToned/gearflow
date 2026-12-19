/**
 * The offline store (`offline.store`): an encrypted, scoped record store on the device for offline warehouse
 * mode (FEATUREDOCS/87).
 *
 * - Encrypted at rest with AES-GCM. The key is a non-extractable WebCrypto key made on this device for this
 *   scope; each record has its own IV, and the scope and record name are bound in as additional data, so a
 *   record can't be moved to another name or scope and still decrypt.
 * - Scoped to one signed-in user + org (`user:org`). Opening it for any other scope wipes it first, so an org
 *   switch or another person signing in never sees the previous scope's jobs.
 * - Locked after the maximum offline age (`isOfflineLocked`): reads return nothing until a sign-in online
 *   touches it again. Signing out wipes it.
 * - Fails soft: no IndexedDB or no WebCrypto means no offline store (the app works online as before).
 *
 * A follow-up moves the key into the OS keychain in the desktop app (spec: Keychain / Credential Manager).
 */

import { isOfflineLocked } from "./policy";

export interface VaultBackend {
  get(key: string): Promise<unknown>;
  put(key: string, value: unknown): Promise<void>;
  del(key: string): Promise<void>;
  keys(): Promise<string[]>;
  clear(): Promise<void>;
}

interface Meta {
  scope: string;
  lastOnlineAt: number | null;
  key: CryptoKey;
}

interface Sealed {
  iv: Uint8Array<ArrayBuffer>;
  data: ArrayBuffer;
}

const META = "meta";
const RECORD = "r:";
const DB_NAME = "rvlt-offline";
const STORE = "records";

const enc = new TextEncoder();
const dec = new TextDecoder();

function idbBackend(): VaultBackend | null {
  if (typeof indexedDB === "undefined") return null;
  let db: Promise<IDBDatabase> | null = null;
  const open = () =>
    (db ??= new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(STORE);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    }));
  const run = async <T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> => {
    const d = await open();
    return new Promise<T | undefined>((resolve, reject) => {
      const t = d.transaction(STORE, mode);
      const req = fn(t.objectStore(STORE));
      t.oncomplete = () => resolve(req ? req.result : undefined);
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error);
    });
  };
  return {
    get: (key) => run("readonly", (s) => s.get(key)),
    put: async (key, value) => void (await run("readwrite", (s) => void s.put(value, key))),
    del: async (key) => void (await run("readwrite", (s) => void s.delete(key))),
    keys: async () => ((await run("readonly", (s) => s.getAllKeys())) ?? []).filter((k): k is string => typeof k === "string"),
    clear: async () => void (await run("readwrite", (s) => void s.clear())),
  };
}

function hasCrypto(): boolean {
  return typeof crypto !== "undefined" && !!crypto.subtle;
}

let defaultBackend: VaultBackend | null | undefined;
function backendOrDefault(b?: VaultBackend | null): VaultBackend | null {
  if (b !== undefined) return b;
  if (defaultBackend === undefined) {
    try {
      defaultBackend = idbBackend();
    } catch {
      defaultBackend = null;
    }
  }
  return defaultBackend;
}

function isMeta(v: unknown): v is Meta {
  return !!v && typeof v === "object" && typeof (v as Meta).scope === "string" && !!(v as Meta).key;
}

export class OfflineVault {
  private constructor(private backend: VaultBackend, private meta: Meta) {}

  /**
   * Open the store for `scope`. A store that holds another scope (or no valid meta) is wiped and started
   * fresh with a new key. Returns null when the device has no store.
   */
  static async open(scope: string, backend?: VaultBackend | null): Promise<OfflineVault | null> {
    const b = backendOrDefault(backend);
    if (!b || !hasCrypto() || !scope) return null;
    const stored = await b.get(META);
    if (isMeta(stored) && stored.scope === scope) return new OfflineVault(b, stored);
    await b.clear();
    const key = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
    const meta: Meta = { scope, lastOnlineAt: null, key };
    await b.put(META, meta);
    return new OfflineVault(b, meta);
  }

  /** Open whatever scope the device last stored, without knowing who is signed in (the no-network launch). */
  static async openExisting(backend?: VaultBackend | null): Promise<OfflineVault | null> {
    const b = backendOrDefault(backend);
    if (!b || !hasCrypto()) return null;
    const stored = await b.get(META);
    return isMeta(stored) ? new OfflineVault(b, stored) : null;
  }

  /** Wipe everything (sign-out, account removal). */
  static async wipe(backend?: VaultBackend | null): Promise<void> {
    const b = backendOrDefault(backend);
    if (b) await b.clear();
  }

  get scope(): string {
    return this.meta.scope;
  }

  get lastOnlineAt(): number | null {
    return this.meta.lastOnlineAt;
  }

  locked(now: number = Date.now()): boolean {
    return isOfflineLocked(this.meta.lastOnlineAt, now);
  }

  /** A verified online session for this scope: resets the offline age clock. */
  async touchOnline(now: number = Date.now()): Promise<void> {
    this.meta = { ...this.meta, lastOnlineAt: now };
    await this.backend.put(META, this.meta);
  }

  private aad(name: string): Uint8Array<ArrayBuffer> {
    return enc.encode(`${this.meta.scope}\u0000${name}`) as Uint8Array<ArrayBuffer>;
  }

  async write(name: string, value: unknown): Promise<void> {
    const iv = crypto.getRandomValues(new Uint8Array(new ArrayBuffer(12)));
    const data = await crypto.subtle.encrypt(
      { name: "AES-GCM", iv, additionalData: this.aad(name) },
      this.meta.key,
      enc.encode(JSON.stringify(value)) as Uint8Array<ArrayBuffer>,
    );
    const sealed: Sealed = { iv, data };
    await this.backend.put(RECORD + name, sealed);
  }

  /** The record, or null when missing, unreadable, or the store is locked. */
  async read<T>(name: string, now: number = Date.now()): Promise<T | null> {
    if (this.locked(now)) return null;
    const sealed = (await this.backend.get(RECORD + name)) as Sealed | undefined;
    if (!sealed?.iv || !sealed.data) return null;
    try {
      const plain = await crypto.subtle.decrypt(
        { name: "AES-GCM", iv: sealed.iv, additionalData: this.aad(name) },
        this.meta.key,
        sealed.data,
      );
      return JSON.parse(dec.decode(plain)) as T;
    } catch {
      return null;
    }
  }

  async remove(name: string): Promise<void> {
    await this.backend.del(RECORD + name);
  }

  /** Record names that start with `prefix`. */
  async names(prefix = ""): Promise<string[]> {
    return (await this.backend.keys())
      .filter((k) => k.startsWith(RECORD + prefix))
      .map((k) => k.slice(RECORD.length));
  }
}

/** An in-memory backend for tests (and anywhere IndexedDB is missing but a store is wanted for one run). */
export function memoryVaultBackend(): VaultBackend & { raw: Map<string, unknown> } {
  const raw = new Map<string, unknown>();
  return {
    raw,
    get: async (k) => raw.get(k),
    put: async (k, v) => void raw.set(k, v),
    del: async (k) => void raw.delete(k),
    keys: async () => [...raw.keys()],
    clear: async () => raw.clear(),
  };
}
