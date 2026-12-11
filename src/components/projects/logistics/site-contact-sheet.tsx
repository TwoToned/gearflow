"use client";

/**
 * The site contact editor (`Site contact` in the page ⋯): who the crew call on the day, printed at the
 * top of the call sheet. One write, the project's own `updateSchedule`.
 */
import * as React from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { useIsMobile } from "@/hooks/use-mobile";
import { useProjectWrites } from "@/hooks/use-native-project-writes";
import type { SiteFacts } from "./schedule-from-project";
import { refreshLogistics } from "./use-logistics-writes";

function SiteForm({
  orgId, projectId, site, onDone,
}: { orgId: string | undefined; projectId: string; site: SiteFacts; onDone: () => void }) {
  const writes = useProjectWrites(orgId);
  const [v, setV] = React.useState({ name: site.contactName, phone: site.contactPhone, email: site.contactEmail });
  const [saving, setSaving] = React.useState(false);
  const on = (k: keyof typeof v) => (e: React.ChangeEvent<HTMLInputElement>) => setV((s) => ({ ...s, [k]: e.target.value }));

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      await writes.updateSchedule(projectId, { siteContactName: v.name, siteContactPhone: v.phone, siteContactEmail: v.email });
      refreshLogistics(projectId);
      toast.success("Site contact saved");
      onDone();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={save} className="flex flex-col gap-4 p-1">
      <SheetHeader>
        <SheetTitle>Site contact</SheetTitle>
        <SheetDescription>Who the crew calls on the day. Printed at the top of the call sheet.</SheetDescription>
      </SheetHeader>
      <div className="space-y-1"><Label htmlFor="sc-name">Name</Label><Input id="sc-name" value={v.name} onChange={on("name")} maxLength={200} /></div>
      <div className="space-y-1"><Label htmlFor="sc-phone">Phone</Label><Input id="sc-phone" type="tel" value={v.phone} onChange={on("phone")} maxLength={50} /></div>
      <div className="space-y-1"><Label htmlFor="sc-email">Email</Label><Input id="sc-email" type="email" value={v.email} onChange={on("email")} maxLength={200} /></div>
      <SheetFooter>
        <Button type="button" variant="line" onClick={onDone}>Cancel</Button>
        <Button type="submit" disabled={saving}>Save</Button>
      </SheetFooter>
    </form>
  );
}

export function SiteContactSheet({
  open, onOpenChange, orgId, projectId, site,
}: { open: boolean; onOpenChange: (o: boolean) => void; orgId: string | undefined; projectId: string; site: SiteFacts }) {
  const isMobile = useIsMobile();
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side={isMobile ? "bottom" : "right"} className="sm:max-w-md">
        <SiteForm orgId={orgId} projectId={projectId} site={site} onDone={() => onOpenChange(false)} />
      </SheetContent>
    </Sheet>
  );
}
