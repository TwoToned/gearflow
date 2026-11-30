"use client";
// use-client: interactive form (react-hook-form + client validation) (R-8.1.1)

import { useEffect } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useCrewAvailabilityWrites } from "@/hooks/use-crew-availability-writes";
import { useServerMutation } from "@/hooks/use-server-mutation";
import type { BlockSource } from "@/lib/crew-record-rows";
import { announceListWrite } from "@/lib/list-write-toast";
import { crewAvailabilitySchema, type CrewAvailabilityFormValues } from "@/lib/validations/crew";

const TYPE_LABELS: Record<string, string> = { UNAVAILABLE: "Unavailable", TENTATIVE: "Tentative", PREFERRED: "Preferred" };
const dateInput = (iso: string) => new Date(iso).toISOString().slice(0, 10);

/** Form values for a block, or the blank add form. */
export function blockFormValues(crewMemberId: string, block?: BlockSource | null): CrewAvailabilityFormValues {
  if (!block) return { crewMemberId, type: "UNAVAILABLE", isAllDay: true, reason: "", startTime: "", endTime: "", startDate: "" as unknown as Date, endDate: "" as unknown as Date };
  return {
    crewMemberId,
    type: block.type as CrewAvailabilityFormValues["type"],
    startDate: dateInput(block.startDate) as unknown as Date,
    endDate: dateInput(block.endDate) as unknown as Date,
    isAllDay: block.isAllDay,
    reason: block.reason ?? "",
    startTime: block.startTime ?? "",
    endTime: block.endTime ?? "",
  };
}

/**
 * `Add availability block` and `Edit availability block…` (BK-P): ONE form. An edit is a full-form save through
 * `crewAvailabilityWrites.updateNative` and its toast carries the exact Undo (`undoUpdateNative`, ids only: the
 * server restores only the fields that edit changed, and only while they are still as it left them).
 */
export function AvailabilityBlockDialog({
  crewMemberId,
  block,
  open,
  onOpenChange,
  onSaved,
}: {
  crewMemberId: string;
  /** Present = editing this block. */
  block?: BlockSource | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved: () => void;
}) {
  const writes = useCrewAvailabilityWrites();
  const form = useForm<CrewAvailabilityFormValues>({ resolver: zodResolver(crewAvailabilitySchema), defaultValues: blockFormValues(crewMemberId, block) });
  const blockId = block?.id;
  // Reopening for another block (or for a new one) starts from that block's values.
  useEffect(() => {
    if (open) form.reset(blockFormValues(crewMemberId, block));
  }, [open, blockId, crewMemberId, block, form]);
  const isAllDay = form.watch("isAllDay");
  const editing = !!block;

  const mutation = useServerMutation({
    mutationFn: async (data: CrewAvailabilityFormValues) => {
      if (!block) return { kind: "add" as const, ...(await writes.add(data)) };
      return { kind: "edit" as const, ...(await writes.update(block.id, data)) };
    },
    onSuccess: (res) => {
      if (res.kind === "edit" && res.changed) {
        announceListWrite({
          title: "Availability block updated",
          undoneTitle: "Block restored",
          performUndo: async () => {
            await writes.undoUpdate(res.id, res.auditId);
            onSaved();
          },
        });
      } else if (res.kind === "edit") {
        toast.message("Nothing changed");
      } else {
        toast.success("Availability block added");
      }
      onSaved();
      onOpenChange(false);
    },
    onError: (e) => toast.error(e.message),
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{editing ? "Edit availability block" : "Add availability block"}</DialogTitle>
        </DialogHeader>
        <form onSubmit={form.handleSubmit((data) => mutation.mutate(data))} className="space-y-4">
          <div className="space-y-1.5">
            <Label>Type</Label>
            <Select value={form.watch("type")} onValueChange={(v) => form.setValue("type", v as CrewAvailabilityFormValues["type"])}>
              <SelectTrigger>
                <SelectValue>{TYPE_LABELS[form.watch("type") ?? ""] ?? form.watch("type")}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="UNAVAILABLE">Unavailable</SelectItem>
                <SelectItem value="TENTATIVE">Tentative</SelectItem>
                <SelectItem value="PREFERRED">Preferred</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label>Start date *</Label>
              <Input type="date" {...form.register("startDate")} aria-invalid={!!form.formState.errors.startDate} />
              {form.formState.errors.startDate && <p className="text-caption text-t-out">{form.formState.errors.startDate.message}</p>}
            </div>
            <div className="space-y-1.5">
              <Label>End date *</Label>
              <Input type="date" {...form.register("endDate")} aria-invalid={!!form.formState.errors.endDate} />
              {form.formState.errors.endDate && <p className="text-caption text-t-out">{form.formState.errors.endDate.message}</p>}
            </div>
          </div>

          <div className="flex items-center gap-2">
            <Checkbox id="isAllDay" checked={isAllDay} onCheckedChange={(v) => form.setValue("isAllDay", v === true)} />
            <Label htmlFor="isAllDay" className="cursor-pointer">All day</Label>
          </div>

          {!isAllDay && (
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label>Start time</Label>
                <Input type="time" {...form.register("startTime")} />
              </div>
              <div className="space-y-1.5">
                <Label>End time</Label>
                <Input type="time" {...form.register("endTime")} />
              </div>
            </div>
          )}

          <div className="space-y-1.5">
            <Label>Reason</Label>
            <Input placeholder="e.g. Holiday, Another gig, Personal" {...form.register("reason")} />
          </div>

          <DialogFooter>
            <Button type="button" variant="line" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button type="submit" loading={mutation.isPending}>{editing ? "Save block" : "Add block"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
