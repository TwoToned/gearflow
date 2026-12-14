"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { useCloseCamera } from "@/components/scanner/camera-close";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

/**
 * The scanner's "What are you scanning for?" pill and menu: ONE look and ONE list of the scans that live on their own
 * pages, shared by the warehouse job's smart scanner (its job stages come first) and the shell's Scan outside a job.
 * The pill is short on purpose (`Picking · #261203`): the camera needs the height, and the job's name is in the menu.
 */
export function ScanModeMenu({ pill, label, stages }: {
  /** The pill's words. */
  pill: string;
  /** The pill's accessible name (the full mode and job). */
  label: string;
  /** This job's own stages (menu items), first; absent outside a job. */
  stages?: ReactNode;
}) {
  // A scan that lives on another page leaves the camera behind: close it with the link (the menu portals outside the panel).
  const close = useCloseCamera();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          className="inline-flex min-h-11 min-w-0 max-w-[55%] shrink items-center gap-1 rounded-full border border-line-2 bg-elev px-3 text-caption font-medium text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red"
          aria-label={label}
        >
          <span className="truncate">{pill}</span>
          <ChevronDown className="size-3.5 shrink-0" aria-hidden="true" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" collisionPadding={8} className="w-72 max-h-[min(60dvh,var(--radix-dropdown-menu-content-available-height))] overflow-y-auto">
        <DropdownMenuGroup>
          <DropdownMenuLabel>What are you scanning for?</DropdownMenuLabel>
        </DropdownMenuGroup>
        {stages}
        {stages && <DropdownMenuSeparator />}
        {!stages && (
          <DropdownMenuItem asChild>
            <Link href="/warehouse" onClick={close}><ScanModeRow title="Pick or load out a job" hint="Choose the job on the Warehouse floor" /></Link>
          </DropdownMenuItem>
        )}
        <DropdownMenuItem asChild>
          <Link href="/warehouse?mode=returning" onClick={close}><ScanModeRow title="Returns from any job" hint="Works out which job each tag came back from" /></Link>
        </DropdownMenuItem>
        <DropdownMenuItem asChild>
          <Link href="/locations" onClick={close}><ScanModeRow title="Stocktake a location" hint="Count a shelf from its page" /></Link>
        </DropdownMenuItem>
        <DropdownMenuItem asChild>
          <Link href="/scan" onClick={close}><ScanModeRow title="Check or test & tag" hint="The Scan page" /></Link>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function ScanModeRow({ title, hint }: { title: string; hint: string }) {
  return (
    <span className="flex flex-col">
      <span className="text-ui-text text-ink">{title}</span>
      <span className="text-caption text-muted">{hint}</span>
    </span>
  );
}
