"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ScanLine } from "lucide-react";
import { useConvexAuth, useMutation, useQuery } from "convex/react";
import { api } from "../../../convex/_generated/api";
import { Button } from "@/components/ui/button";
import { CameraScannerDialog } from "@/components/scanner/camera-scanner-dialog";
import { useScanFeedback } from "@/hooks/use-scan-feedback";
import { convexErrorMessage } from "@/lib/errors/convex-error-message";
import { deviceLabelFrom, newClientScanId } from "@/lib/scan-pair";
import { cn } from "@/lib/utils";

/** The same tag held in frame reads again and again; one send per tag per this window. */
const SAME_TAG_MS = 2_000;
const claimedKey = (sessionId: string) => `scan-pair:claimed:${sessionId}`;

type Tone = "ok" | "warn" | "error";
interface Row {
  clientScanId: string;
  raw: string;
  tone: Tone | null;
  message: string | null;
}

type PhoneView = ReturnType<typeof usePhoneView>;
function usePhoneView(sessionId: string, isAuthenticated: boolean) {
  return useQuery(api.scanSessions.phoneView, isAuthenticated ? { sessionId } : "skip");
}

type ClaimState = "idle" | "claiming" | "done" | { error: string };

/** Read the secret from the fragment once, strip it from the address bar (and history) at once, then claim it. */
function useClaim(sessionId: string, isAuthenticated: boolean) {
  const claim = useMutation(api.scanSessions.claimNative);
  const [state, setState] = useState<ClaimState>("idle");
  const [secret, setSecret] = useState<string | null>(null);
  const [noCode, setNoCode] = useState(false);
  const read = useRef(false);
  useEffect(() => {
    if (read.current) return;
    read.current = true;
    const fromHash = window.location.hash.replace(/^#/, "");
    window.history.replaceState(null, "", window.location.pathname + window.location.search);
    // A reload after claiming has no fragment, and needs none: the server knows this phone now.
    queueMicrotask(() => (fromHash ? setSecret(fromHash) : setNoCode(!sessionStorage.getItem(claimedKey(sessionId)))));
  }, [sessionId]);

  useEffect(() => {
    if (!isAuthenticated || !secret) return;
    setSecret(null);
    setState("claiming");
    void claim({ sessionId, secret, deviceLabel: deviceLabelFrom(navigator.userAgent) })
      .then((r) => {
        if (!r.ok) return setState({ error: r.message });
        sessionStorage.setItem(claimedKey(sessionId), "1");
        setState("done");
      })
      .catch((e) => setState({ error: convexErrorMessage(e, "Couldn't connect to the laptop. Check the connection and scan the code again.") }));
  }, [isAuthenticated, secret, claim, sessionId]);
  return { state, noCode };
}

/** The list: the server's last reads with the laptop's answers, then any sends not there yet. */
function useRows(view: PhoneView, sent: { clientScanId: string; raw: string }[]): Row[] {
  const recent = view?.recent;
  return useMemo(() => {
    const server = recent ?? [];
    const known = new Set(server.map((r) => r.clientScanId));
    const waiting = sent.filter((s) => !known.has(s.clientScanId)).map((s) => ({ ...s, tone: null, message: null }));
    const answered = server.map((r) => ({ clientScanId: r.clientScanId, raw: r.raw, tone: r.tone, message: r.message }));
    return [...waiting.reverse(), ...answered].slice(0, 20);
  }, [recent, sent]);
}

/** Each answer from the laptop sounds and buzzes once (the user's scan-feedback setting decides if it does). */
function useAnswerFeedback(view: PhoneView) {
  const { play } = useScanFeedback();
  const answered = useRef(new Set<string>());
  const recent = view?.recent;
  useEffect(() => {
    for (const r of recent ?? []) {
      if (!r.tone || answered.current.has(r.clientScanId)) continue;
      answered.current.add(r.clientScanId);
      play(r.tone === "ok" ? "success" : r.tone === "warn" ? "exception" : "error");
    }
  }, [recent, play]);
}

/** Send a read once per tag per `SAME_TAG_MS`; remember it locally until the server lists it. */
function useSender(sessionId: string) {
  const push = useMutation(api.scanSessions.pushScanNative);
  const [sent, setSent] = useState<{ clientScanId: string; raw: string }[]>([]);
  const last = useRef<{ raw: string; at: number } | null>(null);
  const send = (raw: string) => {
    const value = raw.trim();
    const now = Date.now();
    if (!value || (last.current?.raw === value && now - last.current.at < SAME_TAG_MS)) return;
    last.current = { raw: value, at: now };
    const clientScanId = newClientScanId();
    setSent((s) => [...s.slice(-19), { clientScanId, raw: value }]);
    // A failure means the session ended under us: the status line says so.
    void push({ sessionId, clientScanId, raw: value }).catch(() => {});
  };
  return { sent, send };
}

/**
 * Phone as scanner (FEATUREDOCS/85): the phone half. It claims the laptop's one-time code, waits for the laptop to
 * allow it by name, then turns the phone into a continuous scanner whose reads go to the laptop's window and whose
 * results come back here. It never reads tenant data: only the laptop's words for each of its own reads.
 *
 * A read sent while the phone is offline waits in the Convex client's queue and goes, in order, when it reconnects;
 * the list shows it as "Sending…" until the laptop answers.
 */
export function PairPhoneScreen({ sessionId }: { sessionId: string }) {
  const { isAuthenticated, isLoading } = useConvexAuth();
  const end = useMutation(api.scanSessions.endNative);
  const view = usePhoneView(sessionId, isAuthenticated);
  const claim = useClaim(sessionId, isAuthenticated);
  const { sent, send } = useSender(sessionId);
  const rows = useRows(view, sent);
  useAnswerFeedback(view);
  const [cameraOpen, setCameraOpen] = useState(false);
  const owner = view?.ownerName ?? "the laptop";
  const loading = isLoading || (isAuthenticated && view === undefined) || claim.state === "claiming";

  return (
    <main className="mx-auto flex w-full max-w-md flex-col gap-4 p-4">
      <h1 className="text-page-title font-semibold text-ink">Phone scanner</h1>
      <PhoneBody
        loading={loading}
        claim={claim}
        view={view}
        owner={owner}
        rows={rows}
        onStart={() => setCameraOpen(true)}
        onEnd={() => void end({ sessionId }).catch(() => {})}
      />
      {cameraOpen && view?.status === "active" ? (
        <CameraScannerDialog
          open
          onOpenChange={setCameraOpen}
          onScan={send}
          title={`Scanning for ${owner}`}
          continuous
          panel={<div className="p-3"><ResultList rows={rows} /></div>}
        />
      ) : null}
    </main>
  );
}

function PhoneBody({
  loading,
  claim,
  view,
  owner,
  rows,
  onStart,
  onEnd,
}: {
  loading: boolean;
  claim: { state: ClaimState; noCode: boolean };
  view: PhoneView;
  owner: string;
  rows: Row[];
  onStart: () => void;
  onEnd: () => void;
}) {
  if (loading) return <p role="status" className="text-ui-text text-muted">Connecting to the laptop…</p>;
  if (typeof claim.state === "object") return <p role="alert" className="text-reading-body text-ink">{claim.state.error}</p>;
  if (!view) {
    return (
      <p className="text-reading-body text-ink">
        {claim.noCode ? "Open this page by scanning the code on the laptop." : "This code has expired or was already used. Show a new code on the laptop."}
      </p>
    );
  }
  if (view.status === "requested" || view.status === "waiting") {
    return <p aria-live="polite" className="text-reading-body text-ink">Waiting for {owner} to allow this phone on the laptop.</p>;
  }
  if (view.status === "active") {
    return (
      <div className="flex flex-col gap-4">
        <p aria-live="polite" className="text-reading-body text-ink">Scanning for {owner}&apos;s laptop.</p>
        <Button size="lg" className="min-h-14 w-full" onClick={onStart}>
          <ScanLine aria-hidden="true" /> Start scanning
        </Button>
        <ResultList rows={rows} />
        <Button variant="line" className="min-h-11 self-start" onClick={onEnd}>End</Button>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-4">
      <p aria-live="polite" className="text-reading-body text-ink">{view.endWords ?? "This scan session has ended."}</p>
      <ResultList rows={rows} />
    </div>
  );
}

const TONE_CLASS: Record<Tone, string> = {
  ok: "border-ok/60 bg-ok-soft",
  warn: "border-warn/60 bg-warn-soft",
  error: "border-red/60 bg-red-soft",
};

function ResultList({ rows }: { rows: Row[] }) {
  if (rows.length === 0) return <p className="text-caption text-muted">Scans and what the laptop made of them show here.</p>;
  return (
    <ul className="flex flex-col gap-1.5" aria-live="polite">
      {rows.map((r) => (
        <li
          key={r.clientScanId}
          className={cn("flex flex-col rounded-[var(--r)] border px-3 py-2", r.tone ? TONE_CLASS[r.tone] : "border-line bg-paper")}
        >
          <span className="truncate font-mono text-ui-text text-ink">{r.raw}</span>
          <span className="text-caption text-muted">{r.message ?? "Sending…"}</span>
        </li>
      ))}
    </ul>
  );
}
