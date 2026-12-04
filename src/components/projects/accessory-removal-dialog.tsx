"use client";

import * as React from "react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";

/**
 * "Remove with a reason" for ONE catalog-default accessory (spec §7.2). The reason is required, as in the Edit
 * accessories editor; the write is the parent's one accessory plan write (the caller sends it).
 */
export function AccessoryRemovalDialog({
  target,
  onClose,
  onConfirm,
}: {
  /** The accessory being removed (its name), or `null` while closed. */
  target: { name: string } | null;
  onClose: () => void;
  onConfirm: (reason: string) => void;
}) {
  const [reason, setReason] = React.useState("");
  const trimmed = reason.trim();
  return (
    <Dialog
      open={!!target}
      onOpenChange={(open) => {
        if (!open) {
          setReason("");
          onClose();
        }
      }}
    >
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>Remove {target?.name}</DialogTitle>
          <DialogDescription>It ships with this item by default. Say why it is coming off; the reason stays on the line.</DialogDescription>
        </DialogHeader>
        <Input
          autoFocus
          aria-label="Reason"
          placeholder="Reason"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && trimmed) {
              onConfirm(trimmed);
              setReason("");
            }
          }}
        />
        <DialogFooter>
          <Button type="button" variant="line" onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="button"
            disabled={!trimmed}
            onClick={() => {
              onConfirm(trimmed);
              setReason("");
            }}
          >
            Remove
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
