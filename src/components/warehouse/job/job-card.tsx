"use client";

import type * as React from "react";

/**
 * The warehouse job's ONE card (prototype `#card`, J16): the stage row, the scan dock + result line, both toolbars,
 * the table and the footer all sit inside one bordered, lit surface. On a phone the card drops its border and
 * padding and the page is the surface (prototype `.card` at <= 859px). Not `overflow-hidden`: the sticky action
 * bar and the portaled menus must not be clipped.
 */
export function JobCard({ children }: { children: React.ReactNode }) {
  return (
    <section
      data-testid="job-card"
      className="flex flex-col gap-3 md:rounded-[var(--r-lg)] md:border-2 md:border-line-2 md:bg-card md:p-4 md:shadow-[var(--sh-card)]"
    >
      {children}
    </section>
  );
}
