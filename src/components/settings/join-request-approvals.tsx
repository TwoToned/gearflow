"use client";
// use-client: ticks, role words and the bulk bar are interactive (R-8.1.1)

import * as React from "react";
import { Check, Clock, X } from "lucide-react";
import { toast } from "sonner";

import { useFormatters } from "@/components/providers/format-provider";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useServerMutation } from "@/hooks/use-server-mutation";
import { useServerQuery } from "@/hooks/use-server-query";
import { useActiveOrganization } from "@/lib/auth-client";
import { joinBulkSummary, runJoinBulk } from "@/lib/join-request-bulk";
import { ASSIGNABLE_ROLE_OPTIONS } from "@/lib/role-descriptions";
import { useCurrentRole } from "@/lib/use-permissions";
import { assignableRoles } from "@/lib/team-model";
import { approveJoinRequest, getPendingJoinRequests, rejectJoinRequest } from "@/server/org-join";

type JoinRequest = { id: string; name?: string | null; email: string; createdAt: string | number | Date };

/** Only the roles this viewer may give (the ONE role policy the server enforces). */
function RoleSelect({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const { role: viewerRole } = useCurrentRole();
  const roles = assignableRoles(viewerRole);
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger className="h-8 w-36 text-xs">
        <SelectValue>{ASSIGNABLE_ROLE_OPTIONS.find((r) => r.value === value)?.label}</SelectValue>
      </SelectTrigger>
      <SelectContent>
        {roles.map((r) => (
          <SelectItem key={r.value} value={r.value}>
            {r.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function RequestRow(p: {
  request: JoinRequest;
  ticked: boolean;
  role: string;
  busy: boolean;
  onTick: (on: boolean) => void;
  onRole: (v: string) => void;
  onApprove: () => void;
  onReject: () => void;
}) {
  const { request } = p;
  const { formatDate } = useFormatters();
  return (
    <div className="flex items-center gap-2 rounded-md border p-3">
      <Checkbox checked={p.ticked} onCheckedChange={(c) => p.onTick(c === true)} aria-label={`Select ${request.name || request.email}`} />
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex items-center gap-2">
          <p className="truncate text-sm font-medium">{request.name || request.email}</p>
          {request.name && <span className="truncate text-xs text-muted">{request.email}</span>}
        </div>
        <p className="text-xs text-muted">{formatDate(new Date(request.createdAt))}</p>
      </div>
      <RoleSelect value={p.role} onChange={p.onRole} />
      <Button size="sm" variant="line" aria-label={`Approve ${request.email}`} onClick={p.onApprove} disabled={p.busy}>
        <Check className="h-3.5 w-3.5" />
      </Button>
      <Button size="sm" variant="line" aria-label={`Reject ${request.email}`} onClick={p.onReject} disabled={p.busy}>
        <X className="h-3.5 w-3.5" />
      </Button>
    </div>
  );
}

function RejectConfirm({ count, onCancel, onConfirm }: { count: number; onCancel: () => void; onConfirm: () => void }) {
  return (
    <Dialog open={count > 0} onOpenChange={(o) => !o && onCancel()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{`Reject ${count} ${count === 1 ? "request" : "requests"}?`}</DialogTitle>
          <DialogDescription>They are told no and the requests are closed. This can&apos;t be undone; they can ask again.</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button type="button" variant="line" onClick={onCancel}>
            Keep them
          </Button>
          <Button type="button" onClick={onConfirm}>
            Reject
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function BulkBar({ count, busy, onApprove, onReject, onClear }: { count: number; busy: boolean; onApprove: () => void; onReject: () => void; onClear: () => void }) {
  if (count === 0) return null;
  return (
    <div className="flex items-center gap-2 rounded-md border border-line bg-paper-2 px-3 py-2">
      <span className="flex-1 text-sm text-ink-2">{count} selected</span>
      <Button size="sm" onClick={onApprove} disabled={busy}>{`Approve ${count}`}</Button>
      <Button size="sm" variant="line" onClick={onReject} disabled={busy}>{`Reject ${count}`}</Button>
      <Button size="sm" variant="line" onClick={onClear} disabled={busy}>Clear</Button>
    </div>
  );
}

/** Ticked ids that are still pending, plus the bulk handlers: each loops the existing per-request write. */
function useBulk(requests: JoinRequest[], roles: Record<string, string>, refetch: () => void) {
  const [ticked, setTicked] = React.useState<Set<string>>(new Set());
  const [confirmReject, setConfirmReject] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const ids = requests.filter((r) => ticked.has(r.id)).map((r) => r.id);
  const run = async (verb: "Approved" | "Rejected", write: (id: string) => Promise<unknown>) => {
    setBusy(true);
    const out = await runJoinBulk(ids, write);
    setBusy(false);
    setTicked(new Set(out.failed.map((f) => f.id)));
    refetch();
    (out.failed.length ? toast.error : toast.success)(joinBulkSummary(verb, ids.length, out));
  };
  return {
    ids, busy, confirmReject, setConfirmReject,
    tick: (id: string, on: boolean) => setTicked((t) => { const n = new Set(t); if (on) n.add(id); else n.delete(id); return n; }),
    clear: () => setTicked(new Set()),
    approve: () => void run("Approved", (id) => approveJoinRequest(id, roles[id])),
    reject: () => { setConfirmReject(false); void run("Rejected", (id) => rejectJoinRequest(id)); },
  };
}

/** B2 (#1094): verified-domain "ask to join" requests, reviewed in Settings > Team: tick rows for a bulk Approve / Reject. */
export function JoinRequestApprovals() {
  const { data: activeOrg } = useActiveOrganization();
  const orgId = activeOrg?.id;
  const [roleOverrides, setRoleOverrides] = React.useState<Record<string, string>>({});
  const { data: requests, isLoading, refetch } = useServerQuery({
    queryKey: ["org-join-requests", orgId],
    queryFn: () => getPendingJoinRequests(),
  });
  const approveMut = useServerMutation({
    mutationFn: ({ id, role }: { id: string; role?: string }) => approveJoinRequest(id, role),
    onSuccess: () => { refetch(); toast.success("Request approved"); },
    onError: (err: Error) => toast.error(err.message),
  });
  const rejectMut = useServerMutation({
    mutationFn: (id: string) => rejectJoinRequest(id),
    onSuccess: () => { refetch(); toast.success("Request rejected"); },
    onError: (err: Error) => toast.error(err.message),
  });
  const list = (requests ?? []) as JoinRequest[];
  const bulk = useBulk(list, roleOverrides, refetch);

  if (isLoading) return <div className="h-20 animate-pulse rounded-md bg-paper-2" />;
  if (list.length === 0) {
    return (
      <div className="py-6 text-center text-sm text-muted">
        <Clock className="mx-auto mb-2 h-8 w-8 opacity-50" />
        No pending join requests.
      </div>
    );
  }
  return (
    <div className="space-y-3">
      <BulkBar count={bulk.ids.length} busy={bulk.busy} onApprove={bulk.approve} onReject={() => bulk.setConfirmReject(true)} onClear={bulk.clear} />
      {list.map((request) => (
        <RequestRow
          key={request.id}
          request={request}
          ticked={bulk.ids.includes(request.id)}
          role={roleOverrides[request.id] || "member"}
          busy={bulk.busy || approveMut.isPending || rejectMut.isPending}
          onTick={(on) => bulk.tick(request.id, on)}
          onRole={(v) => setRoleOverrides({ ...roleOverrides, [request.id]: v })}
          onApprove={() => approveMut.mutate({ id: request.id, role: roleOverrides[request.id] })}
          onReject={() => rejectMut.mutate(request.id)}
        />
      ))}
      <RejectConfirm count={bulk.confirmReject ? bulk.ids.length : 0} onCancel={() => bulk.setConfirmReject(false)} onConfirm={bulk.reject} />
    </div>
  );
}
