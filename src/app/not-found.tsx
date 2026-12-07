import Link from "next/link";
import { Compass } from "lucide-react";

import { Button } from "@/components/ui/button";

/**
 * The one "no such page" screen (an unknown URL, or `notFound()` from a page): on the brand's paper, in its words,
 * with one way back. Public: it reads no identity or tenant data, so it is safe outside the app shell.
 */
export default function NotFound() {
  return (
    <main className="flex min-h-svh items-center justify-center bg-paper p-4 text-ink">
      <div className="max-w-sm space-y-4 text-center">
        <Compass aria-hidden="true" className="mx-auto size-12 text-muted" />
        <h1 className="t-page-title">This page isn&apos;t here</h1>
        <p className="t-reading-body text-muted">The link may be old, or the page may have moved. Everything else is where you left it.</p>
        <Button asChild>
          <Link href="/dashboard">Go to Home</Link>
        </Button>
      </div>
    </main>
  );
}
