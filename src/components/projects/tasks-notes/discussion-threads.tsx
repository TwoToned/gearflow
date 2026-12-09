"use client";

import { useState } from "react";
import { toast } from "sonner";

import { MentionChips, MentionPicker, useBlockingAllowed, useCommentThreads, type Comment, type Member, type Thread } from "@/components/collaboration/comment-thread-panel";
import { useAuthedQuery } from "@/hooks/use-authed-query";
import { useCollaborationWrites } from "@/hooks/use-collaboration-writes";
import { useServerMutation } from "@/hooks/use-server-mutation";
import { useServerQuery } from "@/hooks/use-server-query";
import { getForegroundColor, getUserInitials, timeAgo } from "@/lib/collaboration-colors";
import { getMentionableMembers } from "@/server/org-members";
import { cn, focusRing } from "@/lib/utils";
import { api } from "../../../../convex/_generated/api";

/**
 * The job Discussion, calm (UX §8c): a one-line `Start a discussion…` composer on
 * top that opens in place, then one quiet row per thread: avatar, author name, age,
 * `● Blocking · holds prep`, the text, `n replies ›` and the `Resolve` / `Block prep`
 * words. Resolved threads fold behind `Show n resolved ›`. The writes and gates are
 * the Sheet's own (`useCollaborationWrites`: `project:manage_line_items` to block);
 * only the rendering differs from `CommentThreadBody`, which stays for every other
 * consumer. No colour here is hard-coded: red is the `error` token.
 */

const bit = cn("rounded-sm text-caption [@media(pointer:coarse)]:min-h-11", focusRing);

function Avatar({ name, color }: { name: string; color: string }) {
  return (
    <span
      aria-hidden="true"
      className="mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full text-[9px] font-bold"
      style={{ background: color, color: getForegroundColor(color) }}
    >
      {getUserInitials(name)}
    </span>
  );
}

function Reply({ c }: { c: Comment }) {
  return (
    <div className="mt-2 border-l border-line pl-3">
      <span className="text-caption font-semibold text-ink">{c.authorName}</span> <span className="text-caption text-faint">{timeAgo(c.createdAt)}</span>
      <p className="whitespace-pre-wrap break-words text-ui-text">{c.body}</p>
    </div>
  );
}

/** What a thread row prints, from the thread and its comments (the first comment is the post). */
function threadFacts(thread: Thread, comments: Comment[] | undefined) {
  const [first, ...replies] = comments ?? [];
  const n = replies.length;
  return {
    first,
    replies,
    author: first?.authorName ?? thread.createdByName,
    mentionIds: thread.mentionUserIds ?? first?.mentionUserIds ?? [],
    replyLabel: n === 0 ? "Reply" : `${n} ${n === 1 ? "reply" : "replies"}`,
  };
}

function ThreadRow({ orgId, thread, members, allowBlocking }: { orgId: string; thread: Thread; members: Member[]; allowBlocking: boolean }) {
  const [expanded, setExpanded] = useState(false);
  const [reply, setReply] = useState("");
  const { addComment, resolveThread, reopenThread, setThreadBlocking } = useCollaborationWrites();
  const comments = useAuthedQuery(api.collaboration.listComments, { orgId, threadId: thread._id }) as Comment[] | undefined;
  const onError = (e: Error) => toast.error(e.message);
  const addMut = useServerMutation({ mutationFn: (body: string) => addComment(thread._id, body), onSuccess: () => setReply(""), onError });
  const resolveMut = useServerMutation({ mutationFn: () => resolveThread(thread._id), onError });
  const reopenMut = useServerMutation({ mutationFn: () => reopenThread(thread._id), onError });
  const blockMut = useServerMutation({ mutationFn: () => setThreadBlocking(thread._id, !thread.isBlocking), onError });

  const resolved = thread.status === "resolved";
  const { first, replies, author, mentionIds, replyLabel } = threadFacts(thread, comments);

  return (
    <div data-testid={`thread-${thread._id}`} className={cn("flex gap-2 border-t border-line py-3 first:border-t-0", resolved && "opacity-70")}>
      <Avatar name={author} color={first?.authorColor ?? "var(--line-2)"} />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-baseline gap-x-2 text-caption">
          <b className="text-ink">{author}</b>
          <span className="text-faint">{timeAgo(thread.createdAt)}</span>
          {mentionIds.length > 0 && <MentionChips ids={mentionIds} members={members} />}
          {!!thread.isBlocking && !resolved && <span className="font-medium text-red-text">● Blocking · holds prep</span>}
          {resolved && <span className="text-faint">Resolved</span>}
        </div>
        {first && <p className="whitespace-pre-wrap break-words text-ui-text">{first.body}</p>}
        <div className="mt-1 flex flex-wrap items-center gap-x-3">
          <button type="button" aria-expanded={expanded} onClick={() => setExpanded((e) => !e)} className={cn(bit, "text-ink-2 hover:text-ink")}>
            {replyLabel} {expanded ? "▾" : "›"}
          </button>
          <ThreadActions
            resolved={resolved}
            isBlocking={!!thread.isBlocking}
            allowBlocking={allowBlocking}
            mut={{ reopen: reopenMut, resolve: resolveMut, block: blockMut }}
          />
        </div>
        {expanded && <ThreadReplies replies={replies} resolved={resolved} reply={reply} onReply={setReply} onSend={(body) => addMut.mutate(body)} />}
      </div>
    </div>
  );
}

type Mut = { mutate: () => void; isPending: boolean };

function ThreadActions(p: { resolved: boolean; isBlocking: boolean; allowBlocking: boolean; mut: { reopen: Mut; resolve: Mut; block: Mut } }) {
  const btn = (label: string, m: Mut) => (
    <button type="button" onClick={() => m.mutate()} disabled={m.isPending} className={cn(bit, "text-muted hover:text-ink")}>
      {label}
    </button>
  );
  if (p.resolved) return btn("Reopen", p.mut.reopen);
  return (
    <>
      {btn("Resolve", p.mut.resolve)}
      {p.allowBlocking && btn(p.isBlocking ? "Unblock" : "Block prep", p.mut.block)}
    </>
  );
}

function ThreadReplies(p: { replies: Comment[]; resolved: boolean; reply: string; onReply: (v: string) => void; onSend: (body: string) => void }) {
  return (
    <>
      {p.replies.map((c) => (
        <Reply key={c._id} c={c} />
      ))}
      {!p.resolved && (
        <input
          value={p.reply}
          onChange={(e) => p.onReply(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && p.reply.trim()) p.onSend(p.reply.trim());
          }}
          placeholder="Reply… ↵ to send"
          aria-label="Reply"
          className="mt-2 w-full bg-transparent py-1 text-base text-ink outline-none placeholder:text-muted md:text-ui-text"
        />
      )}
    </>
  );
}

function Composer({ projectId, members, allowBlocking }: { projectId: string; members: Member[]; allowBlocking: boolean }) {
  const [composing, setComposing] = useState(false);
  const [text, setText] = useState("");
  const [blocking, setBlocking] = useState(false);
  const [mentions, setMentions] = useState<string[]>([]);
  const { createThread } = useCollaborationWrites();
  const close = () => {
    setComposing(false);
    setText("");
    setBlocking(false);
    setMentions([]);
  };
  const post = useServerMutation({
    mutationFn: (body: string) => createThread("project", projectId, body, undefined, undefined, { isBlocking: blocking, mentionUserIds: mentions.length ? mentions : undefined, projectId }),
    onSuccess: close,
    onError: (e: Error) => toast.error(e.message),
  });

  if (!composing) {
    return (
      <button type="button" onClick={() => setComposing(true)} className={cn("w-full rounded-sm border-b border-line py-2 text-left text-ui-text text-muted hover:text-ink", focusRing)}>
        Start a discussion…
      </button>
    );
  }
  return (
    <div className="rounded-[var(--r-lg)] border border-line p-2">
      <textarea
        autoFocus
        rows={3}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && text.trim()) post.mutate(text.trim());
        }}
        placeholder="What does the team need to decide or know? ⌘↵ posts"
        aria-label="New discussion"
        className="w-full resize-none bg-transparent text-base text-ink outline-none placeholder:text-muted md:text-ui-text"
      />
      <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
        <MentionPicker members={members} selected={mentions} onChange={setMentions} />
        {allowBlocking && (
          <button
            type="button"
            aria-pressed={blocking}
            onClick={() => setBlocking((b) => !b)}
            className={cn(bit, blocking ? "font-medium text-red-text" : "text-muted hover:text-ink")}
          >
            {blocking ? "● Blocking · holds prep & dispatch" : "○ Blocking"}
          </button>
        )}
        <span className="ml-auto flex items-center gap-3">
          <button type="button" onClick={close} className={cn(bit, "text-muted hover:text-ink")}>
            Cancel
          </button>
          <button
            type="button"
            disabled={!text.trim() || post.isPending}
            onClick={() => post.mutate(text.trim())}
            className={cn("rounded-[var(--r-md)] bg-ink px-3 py-1 text-caption font-medium text-paper disabled:opacity-50", focusRing)}
          >
            Post
          </button>
        </span>
      </div>
    </div>
  );
}

/** Open / blocking counts for the section heading (`DISCUSSION · 2 open · 1 blocking`). */
export function useDiscussionCounts(orgId: string | undefined, projectId: string) {
  const { openCount, blockingCount } = useCommentThreads({ orgId: orgId ?? "", entityType: "project", entityId: projectId, enabled: !!orgId });
  return { openCount, blockingCount };
}

export function DiscussionThreads({ orgId, projectId }: { orgId: string; projectId: string }) {
  const [showResolved, setShowResolved] = useState(false);
  const allowBlocking = useBlockingAllowed("project");
  const { visibleThreads } = useCommentThreads({ orgId, entityType: "project", entityId: projectId, enabled: true });
  const { data: members } = useServerQuery({ queryKey: ["mentionable-members", orgId], queryFn: getMentionableMembers, enabled: true });
  const memberList = (members ?? []) as Member[];
  const open = (visibleThreads ?? []).filter((t) => t.status !== "resolved");
  const resolved = (visibleThreads ?? []).filter((t) => t.status === "resolved");

  return (
    <div>
      <Composer projectId={projectId} members={memberList} allowBlocking={allowBlocking} />
      {open.map((t) => (
        <ThreadRow key={t._id} orgId={orgId} thread={t} members={memberList} allowBlocking={allowBlocking} />
      ))}
      {visibleThreads && visibleThreads.length === 0 && <p className="py-3 text-caption text-muted">No discussions yet.</p>}
      {resolved.length > 0 && (
        <>
          <button type="button" aria-expanded={showResolved} onClick={() => setShowResolved((s) => !s)} className={cn(bit, "mt-2 text-muted hover:text-ink")}>
            {showResolved ? "Hide" : "Show"} {resolved.length} resolved ›
          </button>
          {showResolved && resolved.map((t) => <ThreadRow key={t._id} orgId={orgId} thread={t} members={memberList} allowBlocking={allowBlocking} />)}
        </>
      )}
    </div>
  );
}
