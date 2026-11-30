"use client";

import * as React from "react";
import { toast } from "sonner";

import { api } from "../../../convex/_generated/api";
import { HISTORY_TYPES, type HistoryRecordKind, type HistoryType } from "../../../convex/lib/historyType";

import { useFormatters } from "@/components/providers/format-provider";
import { LinkButton } from "@/components/people/record-overview";
import { useAuthedQuery } from "@/hooks/use-authed-query";
import { useCollaborationWrites } from "@/hooks/use-collaboration-writes";
import { useActiveOrganization } from "@/lib/auth-client";
import { cn } from "@/lib/utils";

/**
 * A People record's History (spec §9m, audit P2): the Discussion rendering. A one-line composer
 * (`Leave a note for the team`, Post), filter words, day headings, `time who what` rows, `Show 25 more · n left`
 * and a footer `n events · newest first`. A note is an entity-level comment thread on the record
 * (`collaboration.createThread`, the same write the Comments button used); the thread's `started a discussion`
 * audit row is replaced by the note's own text, so a note never shows twice. Everything else is the record's
 * audit log, newest first.
 */
type HistoryKind = "note" | HistoryType;
interface HistoryEvent { key: string; at: number; who: string; text: string; kind: HistoryKind }

const TYPE_LABELS: Record<Exclude<HistoryType, "change">, string> = { job: "Jobs", money: "Money", call: "Calls", time: "Time", order: "Orders", status: "Status", file: "Files" };
/** Which record kind each caller's entity type is; the type words come from the one table beside the derivation. */
const KIND_OF: Record<string, HistoryRecordKind | undefined> = { client: "client", crew: "crew", supplier: "supplier", supplierOrder: "order" };

/** `All · <this record's type words> · Notes · Changes`. */
function wordsFor(kind: HistoryRecordKind | undefined): { key: "all" | HistoryKind; label: string }[] {
  const typed = kind ? HISTORY_TYPES[kind].map((t) => ({ key: t as HistoryKind, label: TYPE_LABELS[t] })) : [];
  return [{ key: "all", label: "All" }, ...typed, { key: "note", label: "Notes" }, { key: "change", label: "Changes" }];
}
const PAGE = 25;
const FETCH = 200;

interface AuditItem { id: string; action?: string; summary?: string; userName?: string; createdAt?: string; type?: HistoryType }
interface Thread { _id: string; createdAt: number; createdByName: string }

/** One thread's opening note, read live (a thread's text lives on its first comment). */
function useNotes(orgId: string | undefined, entityType: string, entityId: string): HistoryEvent[] {
  const threads = useAuthedQuery(api.collaboration.listThreads, orgId ? { orgId, entityType, entityId } : "skip") as Thread[] | undefined;
  const newest = React.useMemo(() => [...(threads ?? [])].sort((a, b) => b.createdAt - a.createdAt).slice(0, FETCH), [threads]);
  return newest.map((t) => ({ key: `n-${t._id}`, at: t.createdAt, who: t.createdByName, text: "", kind: "note" as const }));
}

/** The first comment of a note thread, subscribed on its own (a bounded, newest-first list). */
function NoteText({ orgId, threadId }: { orgId: string; threadId: string }) {
  const comments = useAuthedQuery(api.collaboration.listComments, { orgId, threadId }) as { body: string; createdAt: number }[] | undefined;
  const first = [...(comments ?? [])].sort((a, b) => a.createdAt - b.createdAt)[0];
  return <span className="whitespace-pre-wrap">{first?.body ?? ""}</span>;
}

/** The composer's state and its one write (an entity comment thread); a failed post toasts and keeps the draft. */
function useNotePost(entityType: string, entityId: string) {
  const writes = useCollaborationWrites();
  const [draft, setDraft] = React.useState("");
  const [posting, setPosting] = React.useState(false);
  const post = async () => {
    const text = draft.trim();
    if (!text || posting) return;
    setPosting(true);
    try {
      await writes.createThread(entityType, entityId, text);
      setDraft("");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not post the note");
    } finally {
      setPosting(false);
    }
  };
  return { draft, setDraft, post };
}

/** The one-line composer (`Leave a note for the team`, Post). */
function NoteComposer({ entityType, entityId }: { entityType: string; entityId: string }) {
  const { draft, setDraft, post } = useNotePost(entityType, entityId);
  return (
    <form className="flex items-center gap-3 border-b border-line pb-2" onSubmit={(e) => { e.preventDefault(); void post(); }}>
      <input
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        placeholder="Leave a note for the team"
        aria-label="Add a note"
        autoComplete="off"
        className="min-h-11 w-full bg-transparent text-ui-text text-ink outline-none placeholder:text-muted"
      />
      <LinkButton onClick={() => void post()}>Post</LinkButton>
    </form>
  );
}

export function RecordHistory({ entityType, entityId }: { entityType: string; entityId: string }) {
  const { formatDate, formatDateWithTime } = useFormatters();
  const { data: activeOrg } = useActiveOrganization();
  const orgId = activeOrg?.id;
  const kind = KIND_OF[entityType];
  const data = useAuthedQuery(api.activityLog.recordHistory, orgId && kind ? { orgId, kind, id: entityId } : "skip");
  const WORDS = wordsFor(kind);
  const notes = useNotes(orgId, entityType, entityId);
  const [word, setWord] = React.useState<"all" | HistoryKind>("all");
  const [limit, setLimit] = React.useState(PAGE);

  const audit = ((data?.items ?? []) as unknown as AuditItem[])
    .filter((a) => a.action !== "comment_created")
    .map<HistoryEvent>((a) => ({ key: `a-${a.id}`, at: new Date(a.createdAt ?? 0).getTime(), who: a.userName ?? "", text: a.summary ?? "", kind: a.type ?? "change" }));
  const all = [...audit, ...notes].sort((a, b) => b.at - a.at);
  const visible = word === "all" ? all : all.filter((e) => e.kind === word);
  const shown = visible.slice(0, limit);

  let lastDay = "";
  return (
    <div>
      <NoteComposer entityType={entityType} entityId={entityId} />
      <div role="group" aria-label="Filter" className="flex flex-wrap gap-x-4 py-1">
        {WORDS.map((w) => (
          <button key={w.key} type="button" aria-pressed={word === w.key} onClick={() => { setWord(w.key); setLimit(PAGE); }} className={cn("min-h-9 text-ui-text hover:text-ink", word === w.key ? "font-semibold text-ink" : "text-muted")}>
            {w.label}
          </button>
        ))}
      </div>
      {shown.length === 0 ? (
        <p className="py-6 text-table-cell text-muted">{word === "all" ? "No history yet. Changes, messages and notes show up here as they happen." : "Nothing under this word."}</p>
      ) : (
        shown.map((e) => {
          const day = formatDate(new Date(e.at));
          const heading = day !== lastDay ? day : null;
          lastDay = day;
          return (
            <React.Fragment key={e.key}>
              {heading ? <div className="mt-3 border-b border-line pb-1 text-caption font-semibold text-muted">{heading}</div> : null}
              <div className="flex gap-3 py-1.5 text-table-cell">
                <span className="t-mono w-12 shrink-0 text-muted">{formatDateWithTime(new Date(e.at)).slice(-5)}</span>
                <div className={cn("min-w-0 flex-1 text-ink-2", e.kind === "note" && "text-ink")}>
                  <b className="font-semibold text-ink">{e.who.split(" ")[0]}</b>{" "}
                  {e.kind === "note" && orgId ? <NoteText orgId={orgId} threadId={e.key.slice(2)} /> : e.text}
                </div>
              </div>
            </React.Fragment>
          );
        })
      )}
      <div className="mt-2 flex items-center border-t border-line pt-2 text-caption text-muted">
        <span>{visible.length} {visible.length === 1 ? "event" : "events"} · newest first</span>
        {visible.length > shown.length ? (
          <LinkButton className="ml-auto" onClick={() => setLimit((n) => n + PAGE)}>
            Show {Math.min(PAGE, visible.length - shown.length)} more · {visible.length - shown.length} left
          </LinkButton>
        ) : null}
      </div>
    </div>
  );
}
