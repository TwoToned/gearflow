"use client";
// use-client: opens the device's encrypted offline copy in the browser (IndexedDB, WebCrypto) (R-8.1.1)

import { useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { formatDateWithTime } from "@/lib/formatters";
import { OfflineVault } from "@/lib/offline/vault";
import { JOB_INDEX, jobRecord } from "@/lib/offline/sync";
import type { OfflineJob, OfflineJobIndex } from "@/lib/offline/jobs";
import { OfflineJobList } from "./offline-job-list";
import { OfflineJobView } from "./offline-job";

/** `/warehouse` → the list, `/warehouse/<id>` → that job, anything else → not a warehouse route. */
export function warehouseRoute(pathname: string): { jobId: string | null } | null {
  const m = /^\/warehouse(?:\/([^/?#]+))?\/?$/.exec(pathname);
  if (!m) return null;
  const id = m[1] ? decodeURIComponent(m[1]) : null;
  return { jobId: id === "returns" ? null : id };
}

type Loaded =
  | { kind: "loading" }
  | { kind: "none" }
  | { kind: "locked" }
  | { kind: "ready"; scope: string; index: OfflineJobIndex; job: OfflineJob | null; jobId: string | null };

async function load(jobId: string | null): Promise<Loaded> {
  const vault = await OfflineVault.openExisting();
  if (!vault) return { kind: "none" };
  if (vault.locked()) return { kind: "locked" };
  const index = await vault.read<OfflineJobIndex>(JOB_INDEX);
  if (!index) return { kind: "none" };
  const job = jobId ? await vault.read<OfflineJob>(jobRecord(jobId)) : null;
  return { kind: "ready", scope: vault.scope, index, job, jobId };
}

const pathListeners = new Set<() => void>();
function subscribePath(l: () => void): () => void {
  pathListeners.add(l);
  window.addEventListener("popstate", l);
  return () => {
    pathListeners.delete(l);
    window.removeEventListener("popstate", l);
  };
}
const getPath = () => window.location.pathname;
const getServerPath = () => null;

/** Move within the offline warehouse without a page load (the next load would only serve this page again). */
function goTo(path: string) {
  window.history.pushState(null, "", path);
  for (const l of pathListeners) l();
}

function useOnline(): boolean {
  const [online, setOnline] = useState(true);
  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    update();
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);
  return online;
}

function BackOnline({ href }: { href: string }) {
  return (
    <div className="flex items-center justify-between gap-3 rounded-[var(--radius)] border border-line p-3">
      <span className="text-ink">You’re back online.</span>
      <Button size="sm" onClick={() => window.location.assign(href)}>Open the live page</Button>
    </div>
  );
}

function Header({ title, sub }: { title: string; sub: string }) {
  return (
    <header className="space-y-1">
      <h1 className="t-page-title text-ink">{title}</h1>
      <p className="text-[13px] text-muted">{sub}</p>
    </header>
  );
}

function ReadyView({ state, jobId, onOpen }: { state: Extract<Loaded, { kind: "ready" }>; jobId: string | null; onOpen: (id: string | null) => void }) {
  const copied = `Offline copy from ${formatDateWithTime(new Date(state.index.syncedAt))}`;
  if (!jobId) {
    return (
      <>
        <Header title="Warehouse" sub={`${copied}. Scans you save here send when the job page is open online.`} />
        <OfflineJobList jobs={state.index.jobs} onOpen={onOpen} />
      </>
    );
  }
  if (!state.job) {
    return (
      <>
        <Header title="Warehouse" sub="This job isn’t in the offline copy on this device." />
        <Button variant="line" onClick={() => onOpen(null)}>All kept jobs</Button>
      </>
    );
  }
  return (
    <>
      <Button variant="ghost" size="sm" className="-ml-3" onClick={() => onOpen(null)}>All kept jobs</Button>
      <Header title={`#${state.job.projectNumber} ${state.job.name}`} sub={[state.job.clientName, copied].filter(Boolean).join(" · ")} />
      <OfflineJobView job={state.job} vaultScope={state.scope} />
    </>
  );
}

/**
 * The warehouse with no connection (FEATUREDOCS/87), served by the offline page at the warehouse URL the
 * person opened. Reads only this device's encrypted copy; shows `fallback` when there is none, it's locked,
 * or the route isn't a warehouse one.
 */
type View = "fallback" | "locked" | "wait" | "ready";

function viewFor(onWarehouse: boolean, state: Loaded, jobId: string | null): View {
  if (!onWarehouse || state.kind === "none") return "fallback";
  if (state.kind === "locked") return "locked";
  return state.kind === "ready" && state.jobId === jobId ? "ready" : "wait";
}

export function OfflineWarehouse({ fallback, lockedNote }: { fallback: ReactNode; lockedNote: ReactNode }) {
  const path = useSyncExternalStore(subscribePath, getPath, getServerPath);
  const route = path === null ? null : warehouseRoute(path);
  const onWarehouse = route !== null;
  const jobId = route?.jobId ?? null;
  const [state, setState] = useState<Loaded>({ kind: "loading" });
  const online = useOnline();

  useEffect(() => {
    if (!onWarehouse) return;
    let live = true;
    load(jobId).then((s) => live && setState(s), () => live && setState({ kind: "none" }));
    return () => {
      live = false;
    };
  }, [onWarehouse, jobId]);

  const open = (id: string | null) => goTo(id ? `/warehouse/${encodeURIComponent(id)}` : "/warehouse");

  // Before the path is known (the static HTML, the first render) and off the warehouse: the no-signal screen.
  const view = viewFor(onWarehouse, state, jobId);
  if (view === "fallback") return <>{fallback}</>;
  if (view === "locked") return <>{lockedNote}</>;
  if (view === "wait" || state.kind !== "ready") return null;
  return (
    <main className="mx-auto max-w-3xl space-y-5 p-4 md:p-6">
      {online && <BackOnline href={path ?? "/warehouse"} />}
      <ReadyView state={state} jobId={jobId} onOpen={open} />
    </main>
  );
}
