/**
 * The capability bridge (docs/designs/native-app.md §5, FEATUREDOCS/86).
 *
 * Features ask "can I print a label?", never "am I on Windows?". A capability is
 * available only when the shell says it implements it, so a newer web app on an
 * older shell simply falls back to its browser path.
 */
"use client";

import { useEffect, useState } from "react";
import { detectPlatform, isShell, type PlatformInfo } from "./platform";

export type CapabilityKey = "print.label";

export interface SavedPrinter {
  id: string;
  name: string;
  /** How the shell reaches it: a network Zebra on port 9100, or an OS print queue. */
  transport: "network" | "queue";
}

interface PrintLabelApi {
  /** Printers this computer has saved, for the label-type mapping. */
  listPrinters(): Promise<SavedPrinter[]>;
  /** Save a network printer on this computer. The shell asks the person to confirm in a native dialog. */
  addNetworkPrinter(name: string, ip: string): Promise<SavedPrinter>;
  /** Send a ZPL job to a saved printer. The shell refuses anything that isn't a saved printer id. */
  printZpl(printerId: string, zpl: string): Promise<void>;
}

interface Apis {
  "print.label": PrintLabelApi;
}

type Invoke = <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>;

function tauriInvoke(): Invoke | null {
  if (typeof window === "undefined") return null;
  const tauri = (window as Window & { __TAURI__?: { core?: { invoke?: Invoke } } }).__TAURI__;
  return tauri?.core?.invoke ?? null;
}

const loaders: { [K in CapabilityKey]: (invoke: Invoke) => Apis[K] } = {
  "print.label": (invoke) => ({
    listPrinters: () => invoke<SavedPrinter[]>("list_printers"),
    addNetworkPrinter: (name, ip) => invoke<SavedPrinter>("add_network_printer", { name, ip }),
    printZpl: (printerId, zpl) => invoke<void>("print_label", { printerId, zpl }),
  }),
};

export function capabilityAvailable(key: CapabilityKey, info: PlatformInfo = detectPlatform()): boolean {
  return isShell(info) && info.capabilities.includes(key) && tauriInvoke() !== null;
}

export function loadCapability<K extends CapabilityKey>(key: K, info: PlatformInfo = detectPlatform()): Apis[K] | null {
  const invoke = tauriInvoke();
  if (!invoke || !capabilityAvailable(key, info)) return null;
  return loaders[key](invoke);
}

export type CapabilityState<K extends CapabilityKey> =
  | { status: "checking"; api: null }
  | { status: "available"; api: Apis[K] }
  | { status: "unavailable"; api: null };

/** `{ status, api }`, the same shape `usePushSubscription`'s `support` uses. */
export function useCapability<K extends CapabilityKey>(key: K): CapabilityState<K> {
  const [state, setState] = useState<CapabilityState<K>>({ status: "checking", api: null });
  useEffect(() => {
    const api = loadCapability(key);
    queueMicrotask(() => setState(api ? { status: "available", api } : { status: "unavailable", api: null }));
  }, [key]);
  return state;
}
