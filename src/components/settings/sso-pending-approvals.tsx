"use client";

import { useFormatters } from "@/components/providers/format-provider";
import { useServerQuery } from "@/hooks/use-server-query";
import { useServerMutation } from "@/hooks/use-server-mutation";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { Check, X, Clock } from "lucide-react";
import { getPendingApprovals, approveSSOUser, rejectSSOUser } from "@/server/sso";
import { useActiveOrganization } from "@/lib/auth-client";
import { toast } from "sonner";
import { useCurrentRole } from "@/lib/use-permissions";
import { assignableRoles } from "@/lib/team-model";
import { useState } from "react";


export function SSOPendingApprovals() {
  const { formatDate } = useFormatters();
  const { data: activeOrg } = useActiveOrganization();
  const orgId = activeOrg?.id;
  const [roleOverrides, setRoleOverrides] = useState<Record<string, string>>({});

  const { data: approvals, isLoading, refetch: refetchApprovals } = useServerQuery({
    queryKey: ["sso-pending-approvals", orgId],
    queryFn: () => getPendingApprovals(),
  });

  // Only the roles this viewer may give (the ONE role policy the server enforces): an Admin can't
  // approve someone in as Admin. A suggested role they can't give starts on Member instead.
  const { role: viewerRole } = useCurrentRole();
  const allRoles = assignableRoles(viewerRole);
  const roleFor = (a: { id: string; suggestedRole?: string | null }) =>
    roleOverrides[a.id] || (allRoles.some((r) => r.value === a.suggestedRole) ? a.suggestedRole! : "member");

  const approveMut = useServerMutation({
    mutationFn: ({ id, role }: { id: string; role?: string }) => approveSSOUser(id, role),
    onSuccess: () => {
      refetchApprovals();
      toast.success("User approved");
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const rejectMut = useServerMutation({
    mutationFn: (id: string) => rejectSSOUser(id),
    onSuccess: () => {
      refetchApprovals();
      toast.success("User rejected");
    },
    onError: (err: Error) => toast.error(err.message),
  });

  if (isLoading) {
    return <div className="h-20 animate-pulse rounded-md bg-paper-2" />;
  }

  if (!approvals || approvals.length === 0) {
    return (
      <div className="text-center py-6 text-sm text-muted">
        <Clock className="mx-auto h-8 w-8 mb-2 opacity-50" />
        No pending approvals.
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
      {approvals.map((approval: any) => (
        <div key={approval.id} className="flex items-center justify-between rounded-md border p-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <p className="text-sm font-medium">{approval.name || approval.email}</p>
              {approval.name && (
                <span className="text-xs text-muted">{approval.email}</span>
              )}
            </div>
            <div className="flex items-center gap-2">
              {approval.suggestedRole && (
                <Badge status="neutral" className="text-xs">
                  Suggested: {approval.suggestedRole}
                </Badge>
              )}
              {approval.idpGroups.length > 0 && (
                <span className="text-xs text-muted">
                  Groups: {approval.idpGroups.join(", ")}
                </span>
              )}
            </div>
            <p className="text-xs text-muted">
              {formatDate(approval.createdAt)}
            </p>
          </div>

          <div className="flex items-center gap-2">
            <Select
              value={roleFor(approval)}
              onValueChange={(v) => setRoleOverrides({ ...roleOverrides, [approval.id]: v })}
            >
              <SelectTrigger className="w-36 h-8 text-xs">
                <SelectValue>{allRoles.find((r) => r.value === roleFor(approval))?.label ?? roleFor(approval)}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                {allRoles.map((r) => (
                  <SelectItem key={r.value} value={r.value}>
                    {r.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button
              size="sm"
              variant="line"
              className="text-green-600 border-green-600/20 hover:bg-green-600/10"
              onClick={() =>
                approveMut.mutate({
                  id: approval.id,
                  role: roleFor(approval),
                })
              }
              disabled={approveMut.isPending}
            >
              <Check className="h-3.5 w-3.5" />
            </Button>
            <Button
              size="sm"
              variant="line"
              className="text-red-600 border-red-600/20 hover:bg-red-600/10"
              onClick={() => rejectMut.mutate(approval.id)}
              disabled={rejectMut.isPending}
            >
              <X className="h-3.5 w-3.5" />
            </Button>
          </div>
        </div>
      ))}
    </div>
  );
}
