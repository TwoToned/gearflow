"use client";

import { useState, useEffect } from "react";
import { Save } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { useServerMutation } from "@/hooks/use-server-mutation";
import { useIsViewer } from "@/lib/use-permissions";
import { RecordCard } from "@/components/ui/record-cards/card";

interface NotesEditorProps {
  title?: string;
  initialNotes: string;
  /** Called after a successful save so the parent can refresh its own view. */
  onChanged?: () => void;
  onSave: (notes: string) => Promise<unknown>;
  placeholder?: string;
  rows?: number;
}

export function NotesEditor({
  title = "Notes",
  initialNotes,
  onChanged,
  onSave,
  placeholder = "Add notes...",
  rows = 6,
}: NotesEditorProps) {
  const isViewer = useIsViewer();
  const [notes, setNotes] = useState(initialNotes);
  const hasChanges = notes !== initialNotes;

  useEffect(() => {
    setNotes(initialNotes);
  }, [initialNotes]);

  const mutation = useServerMutation({
    mutationFn: () => onSave(notes),
    onSuccess: () => {
      onChanged?.();
      toast.success(`${title} saved`);
    },
    onError: (e) => toast.error(e.message),
  });

  if (isViewer) {
    return (
      <RecordCard>
        {title ? <h3 className="mb-2 text-card-title font-bold text-ink">{title}</h3> : null}
        <p className="whitespace-pre-wrap text-ui-text text-ink-2">
          {initialNotes || "No notes."}
        </p>
      </RecordCard>
    );
  }

  return (
    <RecordCard>
      <NotesHead title={title} showSave={hasChanges || mutation.isPending} saving={mutation.isPending} onSave={() => mutation.mutate()} />
      <textarea
        value={notes}
        onChange={(e) => setNotes(e.target.value)}
        rows={rows}
        placeholder={placeholder}
        className="w-full rounded-md border border-input bg-transparent px-3 py-2 text-ui-text shadow-sm placeholder:text-muted focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring resize-y"
      />
    </RecordCard>
  );
}

/** The card's title and its Save, which is ABSENT until there is something to save (DESIGN: a verb that doesn't apply is absent, never disabled). */
function NotesHead({ title, showSave, saving, onSave }: { title: string; showSave: boolean; saving: boolean; onSave: () => void }) {
  return (
    <div className="mb-2 flex min-h-8 items-center justify-between">
      {title ? <h3 className="text-card-title font-bold text-ink">{title}</h3> : <span />}
      {showSave ? (
        <Button size="sm" onClick={onSave} disabled={saving}>
          <Save className="mr-1.5 h-3.5 w-3.5" />
          {saving ? "Saving…" : "Save"}
        </Button>
      ) : null}
    </div>
  );
}
