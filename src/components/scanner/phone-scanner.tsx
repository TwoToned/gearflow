"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Smartphone } from "lucide-react";
import QRCode from "react-qr-code";
import { useMutation, useQuery } from "convex/react";
import { toast } from "sonner";
import { api } from "../../../convex/_generated/api";
import { PAIR_HEARTBEAT_MS } from "../../../convex/lib/scanPairing";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { convexErrorMessage } from "@/lib/errors/convex-error-message";
import { buildPairUrl, hashPairSecret, isPairScanResult, makePairSecret, type PairScanResult } from "@/lib/scan-pair";
import { cn } from "@/lib/utils";

/**
 * A laptop scan handler. It may hand back what became of the read (`{ tone, message }`, sync or async) and the phone
 * shows it; any other return tells the phone the read reached the laptop.
 */
export type PhoneScanHandler = (raw: string) => unknown;

const SENT: PairScanResult = { tone: "ok", message: "Sent to the laptop" };

/**
 * "Use phone as scanner" (FEATUREDOCS/85): the laptop half. The button is plain until pressed, so a surface pays for
 * no Convex subscription (and a test needs no Convex provider) until someone pairs. While a phone is paired, every
 * read it sends runs through `onScan`, the SAME handler a USB wedge or the laptop's camera feeds, in order.
 *
 * Shown only on a fine pointer (a laptop or desktop), where there is a phone to pair; a phone has its own camera.
 */
export function PhoneScannerButton({
  onScan,
  disabled,
  className,
  enabled = true,
}: {
  onScan: PhoneScanHandler;
  disabled?: boolean;
  className?: string;
  /** False renders nothing, so a surface can pass its own opt-in straight through. */
  enabled?: boolean;
}) {
  if (!enabled) return null;
  return <PhoneScannerTrigger onScan={onScan} disabled={disabled} className={className} />;
}

function PhoneScannerTrigger({ onScan, disabled, className }: { onScan: PhoneScanHandler; disabled?: boolean; className?: string }) {
  const [started, setStarted] = useState(false);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState<string | null>(null);

  return (
    <>
      <Button
        type="button"
        variant="line"
        size="icon"
        className={cn("relative hidden shrink-0 [@media(pointer:fine)]:inline-flex", className)}
        disabled={disabled}
        aria-label={active ? `Phone scanner on: ${active}. Manage` : "Use phone as scanner"}
        title={active ? `${active} is scanning for this window` : "Use phone as scanner"}
        onClick={() => {
          setStarted(true);
          setOpen(true);
        }}
      >
        <Smartphone aria-hidden="true" />
        {active ? <span aria-hidden="true" className="absolute right-1 top-1 size-2 rounded-full bg-ok" /> : null}
      </Button>
      {started ? (
        <PhoneScannerSession
          open={open}
          onOpenChange={setOpen}
          onScan={onScan}
          onActiveChange={setActive}
          onDone={() => {
            setStarted(false);
            setOpen(false);
            setActive(null);
          }}
        />
      ) : null}
    </>
  );
}

interface Pairing {
  sessionId: string;
  url: string;
}

type LaptopView = NonNullable<ReturnType<typeof useLaptopView>>;
function useLaptopView(sessionId: string | null) {
  return useQuery(api.scanSessions.laptopView, sessionId ? { sessionId } : "skip");
}

/** Make a code (secret in memory, hash to the server). Runs once on mount, from the button's click. */
function usePairingCode() {
  const create = useMutation(api.scanSessions.createNative);
  const [pairing, setPairing] = useState<Pairing | null>(null);
  const [error, setError] = useState<string | null>(null);
  const newCode = useCallback(async () => {
    setError(null);
    setPairing(null);
    try {
      const secret = makePairSecret();
      const { sessionId } = await create({ secretHash: await hashPairSecret(secret) });
      setPairing({ sessionId, url: buildPairUrl(window.location.origin, sessionId, secret) });
    } catch (e) {
      setError(convexErrorMessage(e, "Couldn't make a pairing code. Check the connection and try again."));
    }
  }, [create]);
  const made = useRef(false);
  useEffect(() => {
    if (made.current) return;
    made.current = true;
    void newCode();
  }, [newCode]);
  return { pairing, error, setError, newCode };
}

/** "This page is still open" every 20 s, and an end on page close or unmount, so the phone stops at once. */
function useKeepAlive(sessionId: string | null, isOpen: boolean) {
  const heartbeat = useMutation(api.scanSessions.heartbeatNative);
  const end = useMutation(api.scanSessions.endNative);
  useEffect(() => {
    if (!sessionId || !isOpen) return;
    const id = window.setInterval(() => void heartbeat({ sessionId }).catch(() => {}), PAIR_HEARTBEAT_MS);
    return () => window.clearInterval(id);
  }, [sessionId, isOpen, heartbeat]);
  useEffect(() => {
    if (!sessionId) return;
    const stop = () => void end({ sessionId }).catch(() => {});
    window.addEventListener("pagehide", stop);
    return () => {
      window.removeEventListener("pagehide", stop);
      stop();
    };
  }, [sessionId, end]);
}

async function runOne(handler: PhoneScanHandler, raw: string): Promise<PairScanResult> {
  try {
    const out = await handler(raw);
    return isPairScanResult(out) ? out : SENT;
  } catch {
    return { tone: "error", message: "The laptop couldn't use that scan" };
  }
}

/** Each read the phone sends goes through the laptop's own scan path, once, in order; its result goes back. */
function useRunPending(sessionId: string | null, pending: LaptopView["pending"] | undefined, onScan: PhoneScanHandler) {
  const resolve = useMutation(api.scanSessions.resolveScanNative);
  const onScanRef = useRef(onScan);
  useEffect(() => {
    onScanRef.current = onScan;
  }, [onScan]);
  const handled = useRef(new Set<string>());
  const chain = useRef<Promise<void>>(Promise.resolve());
  useEffect(() => {
    if (!sessionId || !pending) return;
    for (const p of pending) {
      if (handled.current.has(p.eventId)) continue;
      handled.current.add(p.eventId);
      chain.current = chain.current.then(async () => {
        const result = await runOne(onScanRef.current, p.raw);
        await resolve({ sessionId, eventId: p.eventId, tone: result.tone, message: result.message }).catch(() => {});
      });
    }
  }, [sessionId, pending, resolve]);
}

function phoneWho(view: LaptopView | null | undefined): string {
  const name = view?.phoneUserName ?? null;
  const label = view?.phoneDeviceLabel ?? null;
  if (name) return `${name}'s ${label ?? "phone"}`;
  return label ?? "A phone";
}

/** Tell the button whether a phone is scanning; when an active session ends with the dialog closed, say so once. */
function useActiveReport(view: LaptopView | null | undefined, open: boolean, onActiveChange: (label: string | null) => void, onDone: () => void) {
  const status = view?.status ?? null;
  const who = phoneWho(view);
  useEffect(() => {
    onActiveChange(status === "active" ? who : null);
  }, [status, who, onActiveChange]);
  const wasActive = useRef(false);
  useEffect(() => {
    if (status === "active") wasActive.current = true;
    if (status !== "ended" || !wasActive.current || open) return;
    toast(view?.endWords ?? "The phone scanner stopped.");
    onDone();
  }, [status, open, view?.endWords, onDone]);
}

/** One pairing, from its QR to its end. Mounted only after the button is pressed; unmounting ends the session. */
function PhoneScannerSession({
  open,
  onOpenChange,
  onScan,
  onActiveChange,
  onDone,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onScan: PhoneScanHandler;
  onActiveChange: (label: string | null) => void;
  onDone: () => void;
}) {
  const respond = useMutation(api.scanSessions.respondNative);
  const { pairing, error, setError, newCode } = usePairingCode();
  const sessionId = pairing?.sessionId ?? null;
  const view = useLaptopView(sessionId);
  const status = view?.status ?? null;
  const [busy, setBusy] = useState(false);

  useKeepAlive(sessionId, status !== null && status !== "ended");
  useRunPending(sessionId, view?.pending, onScan);
  useActiveReport(view, open, onActiveChange, onDone);

  const answer = async (allow: boolean) => {
    if (!sessionId) return;
    setBusy(true);
    try {
      await respond({ sessionId, answer: allow ? "allow" : "deny" });
      if (allow) onOpenChange(false);
    } catch (e) {
      setError(convexErrorMessage(e, "Couldn't answer the phone. Try again."));
    } finally {
      setBusy(false);
    }
  };

  // Closing the dialog before a phone is scanning drops the code; an active phone keeps scanning.
  const close = (next: boolean) => (!next && status !== "active" ? onDone() : onOpenChange(next));
  const who = phoneWho(view);

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Use phone as scanner</DialogTitle>
          <DialogDescription>
            {status === "active"
              ? `${who} is scanning for this window. Each scan lands here as if you scanned it on this laptop.`
              : "Scan this code with your phone's camera. The phone has to be signed in to the same company."}
          </DialogDescription>
        </DialogHeader>
        <SessionBody error={error} pairing={pairing} view={view} who={who} onNewCode={() => void newCode()} />
        <DialogFooter>
          <SessionActions
            status={error ? "error" : status}
            busy={busy}
            onAnswer={(allow) => void answer(allow)}
            onEnd={onDone}
            onNewCode={() => void newCode()}
          />
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function SessionBody({
  error,
  pairing,
  view,
  who,
  onNewCode,
}: {
  error: string | null;
  pairing: Pairing | null;
  view: LaptopView | null | undefined;
  who: string;
  onNewCode: () => void;
}) {
  if (error) return <p role="alert" className="text-ui-text text-ink">{error}</p>;
  if (!pairing || !view) return <p role="status" className="text-ui-text text-muted">Making a code…</p>;
  if (view.status === "waiting") return <WaitingCode url={pairing.url} expiresAt={view.expiresAt} onNewCode={onNewCode} />;
  if (view.status === "requested") {
    return (
      <p className="text-reading-body text-ink" aria-live="polite">
        <span className="font-semibold">{who}</span> wants to scan for this window.
      </p>
    );
  }
  if (view.status === "active") {
    return <p className="text-ui-text text-muted" aria-live="polite">You can close this. The phone keeps scanning until either side ends it.</p>;
  }
  return <p className="text-ui-text text-ink" aria-live="polite">{view.endWords ?? "This scan session has ended."}</p>;
}

function SessionActions({
  status,
  busy,
  onAnswer,
  onEnd,
  onNewCode,
}: {
  status: string | null;
  busy: boolean;
  onAnswer: (allow: boolean) => void;
  onEnd: () => void;
  onNewCode: () => void;
}) {
  if (status === "requested") {
    return (
      <>
        <Button variant="line" disabled={busy} onClick={() => onAnswer(false)}>Deny</Button>
        <Button disabled={busy} onClick={() => onAnswer(true)}>Allow</Button>
      </>
    );
  }
  if (status === "active") return <Button variant="line" onClick={onEnd}>End</Button>;
  if (status === "ended" || status === "error") return <Button onClick={onNewCode}>Show a new code</Button>;
  return null;
}

/** The QR and how long it is good for. */
function WaitingCode({ url, expiresAt, onNewCode }: { url: string; expiresAt: number; onNewCode: () => void }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);
  const left = Math.max(0, Math.ceil((expiresAt - now) / 1000));
  if (left === 0) {
    return (
      <div className="flex flex-col items-start gap-3">
        <p className="text-ui-text text-ink">This code has expired.</p>
        <Button onClick={onNewCode}>Show a new code</Button>
      </div>
    );
  }
  return (
    <div className="flex flex-col items-center gap-3">
      <div className="rounded-[var(--r)] bg-white p-3">
        <QRCode value={url} size={200} aria-label="Pairing code" />
      </div>
      <p className="text-caption text-muted" aria-live="off">
        Good for {Math.floor(left / 60)}:{String(left % 60).padStart(2, "0")}, and for one phone.
      </p>
    </div>
  );
}
