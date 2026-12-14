"use client";

import { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";

/**
 * The shell's ScanTarget registry (6a).
 *
 * The phone bottom bar's Scan button is global chrome, but what a scan MEANS is
 * the page's call: on a warehouse job it should stage the item onto that job, not
 * navigate away. A page MAY register a handler with `useScanTarget(handler)`;
 * the shell then passes the decoded value to it and does nothing else. With no
 * handler registered, the shell falls back to the outside-a-job lookup
 * (`useScanLookup`: "Open asset ›" / not found / error / no permission).
 *
 * One handler at a time (the page in front): the latest registration wins, and
 * unregistering only clears it if it is still the registered one.
 *
 * A page that shows LIVE results while the camera keeps scanning (the warehouse job's smart scanner) registers
 * with `{ panel: true }`: the shell's camera then stays open and renders an empty panel slot, and the page portals
 * its own panel into it (`useScanPanelHost`). Still ONE camera (the shell's) and ONE scan path (the page's).
 */
export type ScanTargetHandler = (value: string) => void;

interface ScanTargetApi {
  register: (handler: ScanTargetHandler, panel: boolean) => () => void;
  current: () => ScanTargetHandler | null;
}

/** What the page in front registered: nothing, a plain handler, or a handler that fills a live panel. */
export type ScanTargetKind = "none" | "plain" | "panel";

interface PanelSlot {
  kind: ScanTargetKind;
  /** The open shell camera's panel element, or null while it is closed. */
  host: HTMLElement | null;
  setHost: (el: HTMLElement | null) => void;
  /** Closes the open shell camera (a no-op while it is closed): a portalled panel's "Open …" button uses it. */
  close: () => void;
  /** The shell registers how to close its camera while it is open. */
  registerClose: (fn: () => void) => () => void;
}

const ScanTargetContext = createContext<ScanTargetApi | null>(null);
const PanelSlotContext = createContext<PanelSlot>({ kind: "none", host: null, setHost: () => {}, close: () => {}, registerClose: () => () => {} });

export function ScanTargetProvider({ children }: { children: React.ReactNode }) {
  const ref = useRef<{ handler: ScanTargetHandler; panel: boolean } | null>(null);
  const [kind, setKind] = useState<ScanTargetKind>("none");
  const [host, setHost] = useState<HTMLElement | null>(null);
  const closeRef = useRef<(() => void) | null>(null);
  const api = useMemo<ScanTargetApi>(
    () => ({
      register: (handler, panel) => {
        const entry = { handler, panel };
        ref.current = entry;
        setKind(panel ? "panel" : "plain");
        return () => {
          if (ref.current !== entry) return;
          ref.current = null;
          setKind("none");
        };
      },
      current: () => ref.current?.handler ?? null,
    }),
    [],
  );
  const slot = useMemo<PanelSlot>(
    () => ({
      kind,
      host,
      setHost,
      close: () => closeRef.current?.(),
      registerClose: (fn) => {
        closeRef.current = fn;
        return () => {
          if (closeRef.current === fn) closeRef.current = null;
        };
      },
    }),
    [kind, host],
  );
  return (
    <ScanTargetContext.Provider value={api}>
      <PanelSlotContext.Provider value={slot}>{children}</PanelSlotContext.Provider>
    </ScanTargetContext.Provider>
  );
}

/**
 * A page registers its scan handler for as long as it is mounted (and `enabled`, default true); `panel` = it portals
 * live results into the camera.
 */
export function useScanTarget(handler: ScanTargetHandler, opts: { panel?: boolean; enabled?: boolean } = {}): void {
  const api = useContext(ScanTargetContext);
  const latest = useRef(handler);
  const panel = opts.panel === true;
  const enabled = opts.enabled !== false;
  useEffect(() => {
    latest.current = handler;
  });
  useEffect(() => (enabled ? api?.register((value) => latest.current(value), panel) : undefined), [api, panel, enabled]);
}

/** The shell: what the page in front registered, and where the open camera's slot goes. */
export function useScanPanelSlot(): PanelSlot {
  return useContext(PanelSlotContext);
}

/** The page: the open shell camera's panel element to portal into (null while it is closed). */
export function useScanPanelHost(): HTMLElement | null {
  return useContext(PanelSlotContext).host;
}

/** The shell reads the registered handler at scan time (null = use the lookup). */
export function useScanTargetReader(): () => ScanTargetHandler | null {
  const api = useContext(ScanTargetContext);
  return () => api?.current() ?? null;
}
