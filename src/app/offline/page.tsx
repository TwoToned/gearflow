"use client";
// use-client: The reconnect button invokes the browser reload handler, and the warehouse view reads the device copy.
import { WifiOff } from "lucide-react";
import { Button } from "@/components/ui/button";
import { OfflineWarehouse } from "@/components/offline/offline-warehouse";

function NoSignal({ title, children }: { title: string; children: React.ReactNode }) {
  return <main className="flex min-h-svh items-center justify-center p-4">
    <div className="max-w-sm space-y-4 text-center">
      <WifiOff aria-hidden="true" className="mx-auto size-12 text-muted" />
      <h1 className="t-page-title">{title}</h1>
      {children}
      <Button onClick={() => window.location.reload()}>Reconnect</Button>
    </div>
  </main>;
}

/**
 * Public fallback the service worker serves when a page can't load (FEATUREDOCS/19). It never reads identity
 * or the server. At a warehouse URL in the installed app it shows that device's own encrypted offline copy of
 * the warehouse jobs (FEATUREDOCS/87); everywhere else, and when there is no copy, the no-signal screen.
 */
export default function OfflinePage() {
  const fallback = <NoSignal title="No signal in the dock">
    <p className="t-reading-body text-muted">This offline screen is available. Job data and sign-in need a connection.</p>
    <p className="t-reading-body text-muted">Scans saved on this device remain pending until Flow reconnects and verifies the same account, organisation and job. Nothing is confirmed until the server acknowledges it.</p>
  </NoSignal>;
  const locked = <NoSignal title="Offline copy locked">
    <p className="t-reading-body text-muted">This device hasn’t been online for more than 7 days, so its copy of the warehouse jobs is locked. Connect and sign in to unlock it.</p>
  </NoSignal>;
  return <OfflineWarehouse fallback={fallback} lockedNote={locked} />;
}
