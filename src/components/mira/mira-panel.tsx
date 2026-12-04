"use client";

import { useEffect, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Loader2, Send, X, Check } from "lucide-react";
import { ActionMenu } from "@/components/ui/action-menu";
import { buildMiraMenuActions } from "@/lib/row-actions/mira-menu";
import { useCanDo } from "@/lib/use-permissions";
import { getMiraAccess, setMiraWriteAccess } from "@/server/mira-settings";
import { formatClockTime, formatDateDayMonth, formatDateWithTime } from "@/lib/formatters";
import { useSession } from "@/lib/auth-client";
import { cn } from "@/lib/utils";
import { confirmFacts, operationTitle } from "@/lib/mira/confirm-card";
import { useMira } from "@/components/providers/mira-context-provider";
import { useServerMutation } from "@/hooks/use-server-mutation";
import { useServerQuery } from "@/hooks/use-server-query";
import {
  getMiraConversation,
  sendMiraMessage,
  confirmMiraPendingAction,
  dismissMiraPendingAction,
  clearMiraConversation,
  type MiraConversationView,
} from "@/server/mira";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Sheet, SheetOverlay, SheetPortal } from "@/components/ui/sheet";
import { useIsMobile } from "@/hooks/use-mobile";
import { useTrail } from "@/components/layout/breadcrumbs";

type MiraMessage = MiraConversationView["messages"][number];

/**
 * Mira's chat panel — a real, persisted, multi-turn conversation backed by an
 * LLM tool-calling loop (src/lib/mira/agent-loop.ts), not the old single
 * question/answer exchange. See FEATUREDOCS/68.
 *
 * `role: "tool"` messages are internal plumbing (a tool call's raw JSON
 * result) — rendered as a small collapsed trace chip, not a chat bubble.
 * `role: "assistant"` messages carrying a `pendingConfirmation` render a
 * Confirm/Dismiss card: confirming replays the EXACT operation/args Mira
 * already resolved (server-side, src/server/mira.ts), never by asking the
 * model to retry — see tool-defs.ts for why the model has no `confirm`
 * parameter to begin with.
 */
/** The header ⋯ and the org's write-access state (read for any member, flipped by `orgSettings:update` only). */
function useMiraMenu(open: boolean, hasMessages: boolean, newChat: () => void) {
  const router = useRouter();
  const canSettings = useCanDo("orgSettings", "read");
  const { data: access, refetch } = useServerQuery({ queryKey: ["mira-access"], queryFn: () => getMiraAccess(), enabled: open });
  const setAccess = useServerMutation({
    mutationFn: (enabled: boolean) => setMiraWriteAccess(enabled),
    onSuccess: (res) => {
      void refetch();
      toast.success(res.writeAccessEnabled ? "Mira can now make changes (each high-risk one still needs a click)" : "Mira is read-only again; every member's cached key is revoked");
    },
  });
  // Unknown (still loading) reads as ON so a real card never flashes "off"; the server refuses a Confirm it cannot honour anyway.
  const writeAccessEnabled = access?.writeAccessEnabled ?? true;
  const menu = buildMiraMenuActions({
    hasMessages,
    canSettings,
    canManage: access?.canManage ?? false,
    writeAccessEnabled,
    newChat,
    openSettings: () => router.push("/settings/mira"),
    setWriteAccess: (enabled) => setAccess.mutate(enabled),
  });
  return { menu, writeAccessEnabled };
}

export function MiraPanel() {
  const mira = useMira();
  const [question, setQuestion] = useState("");
  const [messages, setMessages] = useState<MiraMessage[]>([]);
  const [loadedConversationId, setLoadedConversationId] = useState<string | null | undefined>(undefined);
  const scrollRef = useRef<HTMLDivElement>(null);
  /** Cards the user confirmed this session: the pending flag clears server-side, so the card is replaced by its done line. */
  const [confirmed, setConfirmed] = useState<Record<string, { title: string; at: number }>>({});

  const { data: conversation, isLoading: isLoadingConversation } = useServerQuery({
    queryKey: ["mira-conversation"],
    queryFn: () => getMiraConversation(),
    enabled: !!mira?.open,
  });

  useEffect(() => {
    if (!conversation || conversation.conversationId === loadedConversationId) return;
    setMessages(conversation.messages);
    setLoadedConversationId(conversation.conversationId);
  }, [conversation, loadedConversationId]);

  useEffect(() => {
    // jsdom (unit tests) doesn't implement Element.scrollTo — guard rather
    // than crash the effect (and the whole render) in that environment.
    const el = scrollRef.current;
    if (el && typeof el.scrollTo === "function") el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
  }, [messages]);

  const ask = useServerMutation({
    mutationFn: (q: string) => sendMiraMessage(q, mira?.pageContext ?? null),
    onSuccess: (res) => {
      setMessages((prev) => [...prev, ...res.newMessages]);
      setQuestion("");
    },
  });

  const confirm = useServerMutation({
    mutationFn: (messageId: string) => confirmMiraPendingAction(messageId),
    onSuccess: (res, messageId) => {
      const op = messages.find((m) => m.id === messageId)?.pendingConfirmation?.operation;
      setConfirmed((prev) => ({ ...prev, [messageId]: { title: op ? operationTitle(op) : "Action", at: Date.now() } }));
      setMessages((prev) => [...prev.map((m) => (m.id === messageId ? { ...m, pendingConfirmation: null } : m)), ...res.newMessages]);
    },
  });

  const dismiss = useServerMutation({
    mutationFn: (messageId: string) => dismissMiraPendingAction(messageId),
    onSuccess: (_res, messageId) => {
      setMessages((prev) => prev.map((m) => (m.id === messageId ? { ...m, pendingConfirmation: null } : m)));
    },
  });

  const clear = useServerMutation({
    mutationFn: () => clearMiraConversation(),
    onSuccess: () => {
      setMessages([]);
      setLoadedConversationId(null);
    },
  });

  const pageName = useMiraPageName();
  const { menu, writeAccessEnabled } = useMiraMenu(!!mira?.open, messages.length > 0, () => clear.mutate(undefined));

  if (!mira?.open) return null;

  function submit() {
    const q = question.trim();
    if (!q || ask.isPending) return;
    ask.mutate(q);
  }

  const busy = ask.isPending || confirm.isPending;

  return (
    <MiraFrame onClose={() => mira.setOpen(false)}>
      <div className="flex items-center justify-between border-b border-border p-3">
        <span className="grid min-w-0 leading-tight">
          <span className="t-title text-sm text-ink">Ask Mira</span>
          <span className="truncate text-[11px] text-muted" data-testid="mira-looking-at">Looking at {pageName}</span>
        </span>
        <div className="flex items-center gap-1">
          <ActionMenu spec={menu} label="Mira options" />
          <Button type="button" variant="ghost" size="icon" aria-label="Close Mira" onClick={() => mira.setOpen(false)}>
            <X className="h-4 w-4" />
          </Button>
        </div>
      </div>

      <div ref={scrollRef} className="min-h-[10rem] flex-1 space-y-3 overflow-y-auto p-3">
        <MiraMessageList
          isLoadingConversation={isLoadingConversation}
          messages={messages}
          askPending={ask.isPending}
          askError={ask.error}
          confirmed={confirmed}
          writeAccessEnabled={writeAccessEnabled}
          onConfirm={(id) => confirm.mutate(id)}
          onDismiss={(id) => dismiss.mutate(id)}
          actionPending={confirm.isPending || dismiss.isPending}
        />
      </div>

      <div className="flex items-center gap-2 border-t border-border p-3">
        <Input
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") submit();
          }}
          placeholder="Ask a question…"
          aria-label="Ask Mira a question"
          disabled={busy}
        />
        <Button type="button" size="icon" aria-label="Send" onClick={submit} disabled={busy || !question.trim()}>
          {ask.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
        </Button>
      </div>
    </MiraFrame>
  );
}

/** What the header says Mira is looking at: the trail's current page, led by the entity type when one is published. */
function useMiraPageName(): string {
  const mira = useMira();
  const trail = useTrail();
  const current = trail[trail.length - 1].label;
  const type = typeof mira?.pageContext?.entityType === "string" ? mira.pageContext.entityType : null;
  return type ? `${type} · ${current}` : current;
}

/**
 * Where the panel lives (D5, §6d.4): a 384 px panel under the top bar on desktop —
 * hairline left edge, no shadow, overlays the page, Esc closes — and a full-height
 * sheet on a phone. The body is identical in both.
 */
function MiraFrame({ onClose, children }: { onClose: () => void; children: React.ReactNode }) {
  const isMobile = useIsMobile();

  useEffect(() => {
    if (isMobile) return; // the Radix sheet owns Esc
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented) onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [isMobile, onClose]);

  if (isMobile) {
    return (
      <Sheet open onOpenChange={(o) => !o && onClose()}>
        <SheetPortal>
          <SheetOverlay />
          <DialogPrimitive.Content
            aria-describedby={undefined}
            className="fixed inset-0 z-50 flex flex-col bg-paper text-ink"
            style={{ paddingTop: "env(safe-area-inset-top, 0px)", paddingBottom: "env(safe-area-inset-bottom, 0px)" }}
          >
            <DialogPrimitive.Title className="sr-only">Ask Mira</DialogPrimitive.Title>
            {children}
          </DialogPrimitive.Content>
        </SheetPortal>
      </Sheet>
    );
  }
  return (
    <aside
      aria-label="Mira"
      className="fixed bottom-0 right-0 top-14 z-40 flex w-96 flex-col border-l border-line bg-paper"
    >
      {children}
    </aside>
  );
}

/** A date separator goes above the first message of each calendar day. */
function isNewDay(messages: MiraMessage[], i: number): boolean {
  if (i === 0) return true;
  return new Date(messages[i - 1].createdAt).toDateString() !== new Date(messages[i].createdAt).toDateString();
}

/** The scrollable transcript body — split out from MiraPanel so its several
 *  independent conditional sections (empty state, thinking indicator, error)
 *  score their own (low) complexity instead of stacking onto the panel's. */
function MiraMessageList({
  isLoadingConversation,
  messages,
  askPending,
  askError,
  confirmed,
  writeAccessEnabled,
  onConfirm,
  onDismiss,
  actionPending,
}: {
  confirmed: Record<string, { title: string; at: number }>;
  writeAccessEnabled: boolean;
  isLoadingConversation: boolean;
  messages: MiraMessage[];
  askPending: boolean;
  askError: Error | null;
  onConfirm: (messageId: string) => void;
  onDismiss: (messageId: string) => void;
  actionPending: boolean;
}) {
  const isEmpty = !isLoadingConversation && messages.length === 0;
  return (
    <>
      {isEmpty && <p className="text-xs text-muted">Ask about the project you&apos;re viewing, or say &ldquo;list assets&rdquo;.</p>}
      {messages.map((m, i) => (
        <div key={m.id} className="space-y-3">
          {isNewDay(messages, i) && <p className="text-center font-mono text-[11px] text-muted">{formatDateDayMonth(new Date(m.createdAt))}</p>}
          <MiraMessageRow message={m} confirmed={confirmed[m.id]} writeAccessEnabled={writeAccessEnabled} onConfirm={() => onConfirm(m.id)} onDismiss={() => onDismiss(m.id)} actionPending={actionPending} />
        </div>
      ))}
      {askPending && (
        <div className="flex items-center gap-1.5 text-xs text-muted">
          <Loader2 className="h-3 w-3 animate-spin" /> Mira is thinking…
        </div>
      )}
      {askError && <p className="text-xs text-t-out">{askError.message}</p>}
    </>
  );
}

/**
 * The Confirm card (§6d.4): the operation as words, its arguments, the one line
 * that says who approves. Confirm replays exactly this stored call as the user;
 * the model has no way to press it (it has no `confirm` argument).
 */
function ConfirmCard({
  pending,
  writeAccessEnabled,
  onConfirm,
  onDismiss,
  actionPending,
}: {
  pending: NonNullable<MiraMessage["pendingConfirmation"]>;
  /** Off: the card reads "Write access is off" and offers no Confirm (Mira's key is read-only; it could not run). */
  writeAccessEnabled: boolean;
  onConfirm: () => void;
  onDismiss: () => void;
  actionPending: boolean;
}) {
  const facts = confirmFacts((pending.args ?? {}) as Record<string, unknown>);
  return (
    <div className={cn("border-l-2 pl-2.5 text-[11px]", writeAccessEnabled ? "border-warn" : "border-line-2")} data-testid="mira-confirm-card">
      <p className={cn("mb-0.5 text-[11px] font-medium", writeAccessEnabled ? "text-warn" : "text-muted")}>
        {writeAccessEnabled ? "Needs your confirmation" : "Write access is off"}
      </p>
      <h4 className="text-[12px] font-semibold text-ink">{operationTitle(pending.operation)}</h4>
      <p className="mb-1.5 text-ink">{pending.summary}</p>
      {facts.length > 0 && (
        <dl className="mb-2 grid grid-cols-[84px_1fr] gap-x-2 gap-y-0.5">
          {facts.map((f) => (
            <div key={f.label} className="contents">
              <dt className="text-muted">{f.label}</dt>
              <dd className="min-w-0 break-words text-ink">{f.value}</dd>
            </div>
          ))}
        </dl>
      )}
      {writeAccessEnabled ? (
        <>
          <div className="flex items-center gap-3">
            <Button type="button" size="sm" disabled={actionPending} onClick={onConfirm}>
              <Check className="h-3.5 w-3.5" /> Confirm
            </Button>
            <button type="button" disabled={actionPending} onClick={onDismiss} className="text-muted hover:text-ink disabled:opacity-50">
              Dismiss
            </button>
          </div>
          <p className="mt-1.5 text-muted">
            Mira cannot approve this itself. Confirming replays exactly this call as you. It cannot be undone from here.
          </p>
        </>
      ) : (
        <>
          <p className="text-muted">
            Mira can look things up but not change them until an admin turns on write access.{" "}
            <Link href="/settings/mira" className="text-ink underline underline-offset-2">
              Settings › Mira ›
            </Link>
          </p>
          <button type="button" disabled={actionPending} onClick={onDismiss} className="mt-1.5 text-muted hover:text-ink disabled:opacity-50">
            Dismiss
          </button>
        </>
      )}
    </div>
  );
}

/** The card's done state: what ran, and that the user (not Mira) confirmed it. */
function ConfirmedLine({ title, at }: { title: string; at: number }) {
  return (
    <p className="border-l-2 border-line-2 pl-2.5 text-[11px] text-muted">
      {title} · Confirmed by you · {formatDateWithTime(new Date(at))}
      <span className="block">Done. This can&apos;t be undone from here.</span>
    </p>
  );
}

/** `[YO] Name  09:14` : the initials avatar, who spoke and the mono clock time. */
function MessageHead({ who, at, you }: { who: string; at: number; you?: boolean }) {
  const initials = who
    .split(/\s+/)
    .map((w) => w.charAt(0))
    .join("")
    .slice(0, 2)
    .toUpperCase();
  return (
    <div className="flex items-center gap-2">
      <span
        aria-hidden="true"
        className={cn("grid size-6 shrink-0 place-items-center rounded-full text-[10px] font-semibold", you ? "bg-elev text-ink-2" : "bg-ink text-paper")}
      >
        {initials}
      </span>
      <span className="text-[12px] font-semibold text-ink">{you ? "You" : who}</span>
      <span className="font-mono text-[11px] text-muted">{formatClockTime(at)}</span>
    </div>
  );
}

function MiraMessageRow({
  message,
  confirmed,
  writeAccessEnabled,
  onConfirm,
  onDismiss,
  actionPending,
}: {
  message: MiraMessage;
  writeAccessEnabled: boolean;
  confirmed?: { title: string; at: number };
  onConfirm: () => void;
  onDismiss: () => void;
  actionPending: boolean;
}) {
  const { data: session } = useSession();
  const userName = session?.user.name;
  if (message.role === "tool") {
    // A tool call is a mono dot line (the prototype's `.tool`); the raw result stays one click away.
    return (
      <details className="pl-8 text-[11px] text-muted">
        <summary className="flex cursor-pointer items-center gap-1.5 font-mono">
          <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-muted" /> {message.toolName ?? "tool call"}
        </summary>
        <pre className="mt-1 whitespace-pre-wrap break-words rounded-[var(--r)] bg-paper-2 p-1.5 text-[10px]">{message.content}</pre>
      </details>
    );
  }

  if (message.role === "user") {
    return (
      <div className="space-y-1">
        <MessageHead who={userName || "You"} at={message.createdAt} you />
        <p className="pl-8 text-[13px] text-ink">{message.content}</p>
      </div>
    );
  }

  // assistant — content can be null when the turn was pure tool-calling with
  // no text yet (the tool trace rows around it tell that story instead).
  return (
    <div className="space-y-2">
      <MessageHead who="Mira" at={message.createdAt} />
      {message.content && (
        <div className="prose-mira pl-8 text-[13px] text-ink-2 [&_code]:rounded [&_code]:bg-paper-2 [&_code]:px-1 [&_code]:py-0.5 [&_p]:mb-1.5 [&_p:last-child]:mb-0 [&_ul]:mb-1.5 [&_ul]:list-disc [&_ul]:pl-4 [&_ol]:mb-1.5 [&_ol]:list-decimal [&_ol]:pl-4">
          <ReactMarkdown>{message.content}</ReactMarkdown>
        </div>
      )}
      {message.pendingConfirmation && (
        <ConfirmCard pending={message.pendingConfirmation} writeAccessEnabled={writeAccessEnabled} onConfirm={onConfirm} onDismiss={onDismiss} actionPending={actionPending} />
      )}
      {confirmed && <ConfirmedLine title={confirmed.title} at={confirmed.at} />}
    </div>
  );
}
