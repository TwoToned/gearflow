"use client";

import { useEffect } from "react";
import { ChevronLeft } from "lucide-react";
import { SidebarTrigger } from "@/components/ui/sidebar";
import { ActionMenu } from "@/components/ui/action-menu";
import { usePageOwnsPhoneHead, usePublishedPhoneHeader } from "@/components/layout/shell-header";
import { cn } from "@/lib/utils";
import { CommandSearch } from "./command-search";
import { OfflineStatusChip } from "@/components/offline/offline-status";
import { Notifications } from "./notifications";
import { MiraLauncher } from "@/components/mira/mira-launcher";
import { ShortcutsDialog } from "./shortcuts-dialog";
import { Breadcrumbs, useTrail } from "@/components/layout/breadcrumbs";
import { NavLink } from "@/components/layout/nav-link";
import { usePlatformName } from "@/lib/use-platform-name";

/**
 * The page's identity for the tab title: the trail's last segment (one source, §6d.9). The ONLY writer of
 * `document.title` in the app shell. The root layout's async `generateMetadata` streams its default
 * `<title>` in AFTER hydration, which overwrote a one-shot assignment (tabs read "RVLT Flow — Asset & Rental
 * Management" on most pages), so the title is re-applied whenever the head changes it.
 *
 * Compare with what the browser READS BACK after our own write, never with `want`: the getter strips and collapses
 * whitespace, so a record name with a stray space never equals `want`, and each re-write would re-trigger this observer
 * for ever (a microtask loop: the tab freezes with no error).
 */
function useDocumentTitle(title: string) {
  const platformName = usePlatformName();
  useEffect(() => {
    const want = `${title} — ${platformName}`;
    let settled: string | null = null;
    const apply = () => {
      if (document.title === settled) return;
      document.title = want;
      settled = document.title;
    };
    apply();
    const observer = new MutationObserver(apply);
    observer.observe(document.head, { childList: true, subtree: true, characterData: true });
    return () => observer.disconnect();
  }, [title, platformName]);
}

/**
 * The top bar (56): a real trail (`Jobs › #2341 Hilton › Equipment`, each segment a
 * link, the last in ink), the search field, then the shell actions. On a phone the
 * trail collapses to a back chevron (to the parent crumb) and the title.
 *
 * On a phone the bar is OPAQUE with no backdrop blur: `<main>` is its own scroller below it, so nothing ever slides
 * under the bar, and iOS WebKit draws a `backdrop-filter` element as its own composited layer, which made the title
 * and icons read soft beside the page heading. The frosted bar is desktop-only, where the page scrolls beneath it.
 */
export function TopBar() {
  const trail = useTrail();
  const title = trail[trail.length - 1].label;
  const parentHref = trail.length > 1 ? trail[trail.length - 2].href : undefined;
  useDocumentTitle(title);
  const published = usePublishedPhoneHeader();
  // A page with its own phone head (job, warehouse job) owns the phone's top row: one head, not two.
  const pageOwnsHead = usePageOwnsPhoneHead();

  return (
    <header
      data-page-owns-head={pageOwnsHead || undefined}
      className={cn("sticky z-30 flex shrink-0 items-center gap-2 border-b border-line bg-paper px-4 md:bg-paper/80 md:backdrop-blur-md", pageOwnsHead && "max-md:hidden")}
      style={{ top: 0, paddingTop: "env(safe-area-inset-top, 0px)", minHeight: "calc(3.5rem + env(safe-area-inset-top, 0px))" }}
    >
      {/* Hidden <= 1023px: the rail is forced from `md` to 1023 (D67) and a phone has no drawer (bottom nav + More). */}
      <SidebarTrigger className="-ml-1 rail:hidden" />
      {parentHref && (
        <NavLink href={parentHref} aria-label="Back" className="-ml-2 grid size-11 shrink-0 place-items-center rounded-[var(--r)] text-ink md:hidden">
          <ChevronLeft className="size-5" />
        </NavLink>
      )}
      {/* Phone: the title and, under it, the identity line the page published (`Equipment · Confirmed · 12 – 14 Nov`). */}
      <span className="grid min-w-0 flex-1 leading-tight md:hidden">
        <span className="truncate text-[15px] font-semibold text-ink">{title}</span>
        {published.identity && (
          <span className="truncate text-[11.5px] text-muted" data-testid="phone-identity">
            {published.identity}
          </span>
        )}
      </span>
      <Breadcrumbs trail={trail} className="hidden flex-1 md:block" />
      <div className="ml-auto flex shrink-0 items-center gap-1 sm:gap-2">
        <OfflineStatusChip />
        <CommandSearch />
        <ShortcutsDialog />
        <MiraLauncher />
        <Notifications />
        {/* Phone only: the page's own ⋯ (desktop pages carry theirs in the page header). */}
        {published.menu && <ActionMenu spec={published.menu} label="Page actions" className="md:hidden" />}
      </div>
    </header>
  );
}
