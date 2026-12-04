"use client";

import * as React from "react";
import { createId } from "@paralleldrive/cuid2";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { showError } from "@/lib/show-error";
import { crewDirectMessageSchema } from "@/lib/validations/crew";
import { sendCrewMessage } from "@/server/crew-communication";

export interface MessageRecipient {
  id: string;
  /** First name, for the title and the email's greeting. */
  firstName: string;
  email: string | null;
}

/**
 * `Message <name>…` (BK-P): a free-text EMAIL to crew members, through the same sender the crew offers use
 * (`sendCrewMessage`). Recipients are crew members, never a client. Two steps because it sends mail: compose, then a
 * confirm that says it can't be unsent, so there is no Undo. A person with no email is named and left out.
 * (The mockup's SMS channel needs an SMS provider Flow does not have: email only.)
 */
export function MessageCrewDialog({ recipients, open, onOpenChange }: { recipients: MessageRecipient[]; open: boolean; onOpenChange: (open: boolean) => void }) {
  const [text, setText] = React.useState("");
  const [confirming, setConfirming] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  // Minted per open, so a double click or a retry dedupes at the email scheduler.
  const [messageId, setMessageId] = React.useState(() => createId());

  const reachable = recipients.filter((r) => !!r.email);
  const missing = recipients.filter((r) => !r.email);
  const title = recipients.length === 1 ? `Message ${recipients[0].firstName}` : `Message ${recipients.length} people`;
  const parsed = crewDirectMessageSchema.safeParse({ crewMemberIds: reachable.map((r) => r.id), message: text, messageId });

  function change(next: boolean) {
    if (!next) {
      setConfirming(false);
      setMessageId(createId());
    }
    onOpenChange(next);
  }

  async function send() {
    if (!parsed.success) return;
    setBusy(true);
    try {
      const res = await sendCrewMessage(parsed.data);
      if (res.sent > 0) toast.success(res.sent === 1 ? "Message sent" : `Message sent to ${res.sent} people`);
      if (res.errors.length > 0) toast.error(res.errors.join(" · "));
      if (res.sent > 0) {
        setText("");
        change(false);
      }
    } catch (e) {
      showError(e, { fallbackTitle: "Could not send the message" });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={change}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{confirming ? "Send this message?" : title}</DialogTitle>
          <DialogDescription>
            {confirming
              ? `${reachable.length === 1 ? `${reachable[0].firstName} gets` : `${reachable.length} people get`} this email now. It can't be unsent, so there is no Undo.`
              : `Sent as an email${reachable.length === 1 ? ` to ${reachable[0].email}` : ""}. Never goes to a client.`}
          </DialogDescription>
        </DialogHeader>
        {confirming ? (
          <p className="max-h-40 overflow-auto whitespace-pre-wrap rounded-[var(--r-md)] bg-paper-2 p-3 text-table-cell text-ink-2">{text.trim()}</p>
        ) : (
          <div className="space-y-2">
            <Label htmlFor="crew-message">Message</Label>
            <Textarea id="crew-message" rows={4} value={text} maxLength={2000} onChange={(e) => setText(e.target.value)} placeholder="Short and specific: what, where, when" />
            {missing.length > 0 ? <p className="text-caption text-muted">No email on file for {missing.map((m) => m.firstName).join(", ")}: not sent to them.</p> : null}
          </div>
        )}
        <DialogFooter>
          {confirming ? (
            <>
              <Button variant="line" onClick={() => setConfirming(false)} disabled={busy}>Back</Button>
              <Button onClick={() => void send()} loading={busy} disabled={!parsed.success}>Send message</Button>
            </>
          ) : (
            <>
              <Button variant="line" onClick={() => change(false)}>Cancel</Button>
              <Button onClick={() => setConfirming(true)} disabled={!parsed.success}>Send…</Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
