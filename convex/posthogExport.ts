import { v } from "convex/values";
import { internal } from "./_generated/api";
import { internalAction, internalMutation, internalQuery } from "./_generated/server";
import { reportConvexJobError } from "./lib/errorReporting";
import { toPostHogEvent, type ExportableAuditRow } from "./lib/productEvents";

/**
 * Ships the audit log to PostHog as product events (job lifecycle, money,
 * warehouse, and a generic `flow_audit` for everything else): the server-truth
 * half of the PostHog data foundation. Mapping: `convex/lib/productEvents.ts`.
 *
 * Why a cursor-driven cron and not a hook in the write path: an export per
 * write would schedule one action per audit row (a 500-row bulk return = 500
 * actions) and put an HTTP dependency next to every mutation. This job reads
 * new `activityLogs` rows in `_creationTime` order every minute and sends them
 * in ONE `/batch/` request per page, so writes are untouched and a PostHog
 * outage only delays events (the cursor stays put and the next tick resends).
 * Delivery is at-least-once: a crash between a successful POST and the cursor
 * write resends that page.
 *
 * Inert unless `POSTHOG_KEY` is set on the Convex deployment (the same public
 * ingestion key `errorReporting.ts` uses). The first run with a key starts from
 * NOW: history is never back-filled.
 */
const STREAM = "activityLogs";
const PAGE = 200;
const MAX_PAGES_PER_RUN = 10;

export const readCursor = internalQuery({
  args: {},
  handler: async (ctx) => {
    const row = await ctx.db
      .query("posthogExportCursors")
      .withIndex("by_name", (q) => q.eq("name", STREAM))
      .unique();
    return row ? row.lastCreationTime : null;
  },
});

export const nextPage = internalQuery({
  args: { after: v.number(), limit: v.number() },
  handler: async (ctx, { after, limit }) => {
    return await ctx.db
      .query("activityLogs")
      .withIndex("by_creation_time", (q) => q.gt("_creationTime", after))
      .take(Math.min(limit, PAGE));
  },
});

export const writeCursor = internalMutation({
  args: { lastCreationTime: v.number(), now: v.number() },
  handler: async (ctx, { lastCreationTime, now }) => {
    const row = await ctx.db
      .query("posthogExportCursors")
      .withIndex("by_name", (q) => q.eq("name", STREAM))
      .unique();
    if (!row) {
      await ctx.db.insert("posthogExportCursors", { name: STREAM, lastCreationTime, updatedAt: now });
      return;
    }
    // Never move backwards (two overlapping runs).
    if (lastCreationTime > row.lastCreationTime) {
      await ctx.db.patch(row._id, { lastCreationTime, updatedAt: now });
    }
  },
});

async function postBatch(host: string, key: string, batch: unknown[]): Promise<void> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000); // R-9.6
  try {
    const res = await fetch(`${host}/batch/`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ api_key: key, batch }),
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`PostHog /batch/ answered ${res.status}`);
  } finally {
    clearTimeout(timer);
  }
}

export const run = internalAction({
  args: {},
  handler: async (ctx): Promise<{ sent: number; skipped?: string }> => {
    const key = process.env.POSTHOG_KEY;
    if (!key) return { sent: 0, skipped: "no POSTHOG_KEY" };
    const host = (process.env.POSTHOG_HOST || "https://us.i.posthog.com").replace(/\/+$/, "");
    const now = Date.now();

    const cursor: number | null = await ctx.runQuery(internal.posthogExport.readCursor, {});
    if (cursor === null) {
      await ctx.runMutation(internal.posthogExport.writeCursor, { lastCreationTime: now, now });
      return { sent: 0, skipped: "cursor initialised" };
    }

    let after = cursor;
    let sent = 0;
    try {
      for (let page = 0; page < MAX_PAGES_PER_RUN; page++) {
        const rows: ExportableAuditRow[] = await ctx.runQuery(internal.posthogExport.nextPage, { after, limit: PAGE });
        if (rows.length === 0) break;
        await postBatch(host, key, rows.map(toPostHogEvent));
        after = rows[rows.length - 1]._creationTime;
        await ctx.runMutation(internal.posthogExport.writeCursor, { lastCreationTime: after, now });
        sent += rows.length;
        if (rows.length < PAGE) break;
      }
    } catch (error) {
      await reportConvexJobError("posthogExport.run", error, { sent });
      throw error;
    }
    return { sent };
  },
});
