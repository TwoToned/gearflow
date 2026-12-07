"use client";

import { useEffect } from "react";
import { usePlatformName } from "@/lib/use-platform-name";
import { useBreadcrumbs } from "@/components/layout/breadcrumbs";
import { usePhoneHeader } from "@/components/layout/shell-header";
import type { ActionMenuSpec } from "@/lib/primitives/types";

/**
 * Sets the document title and favicon dynamically, and names the record for the
 * top bar's breadcrumb trail (`useBreadcrumbs`) — so every detail page that already
 * renders <PageMeta title={record name} /> (Job, Asset, Client, Crew member, Kit …)
 * gets a real trail with no extra call. A list page's title is ignored by the trail
 * (it only fills an id segment).
 *
 * `identity` and `menu` are the PHONE header's second line and ⋯ (`usePhoneHeader`,
 * shell-header.tsx): the same two props on the same component, so a page publishes its
 * identity line and Page actions with no second mechanism.
 *
 * Usage: <PageMeta title="Pippin" /> → "Pippin — RVLT Flow"
 *        <PageMeta title="Settings" /> → "Settings — RVLT Flow"
 *        <PageMeta title="#2341 Hilton" identity="Equipment · Confirmed · 12 – 14 Nov" menu={spec} />
 */
export function PageMeta({ title, parent, identity, menu }: { title?: string; parent?: string; identity?: string; menu?: ActionMenuSpec }) {
  const platformName = usePlatformName();
  // `parent` names the record a nested page sits under (an order's supplier), so the trail reads Suppliers › Factory Sound › FQ-20836.
  useBreadcrumbs(parent !== undefined ? [parent, title] : title);
  usePhoneHeader({ identity, menu });

  useEffect(() => {
    document.title = title
      ? `${title} — ${platformName}`
      : `${platformName} — Asset & Rental Management`;
  }, [title, platformName]);

  return null;
}
