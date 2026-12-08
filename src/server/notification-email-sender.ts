"use server";

/**
 * Outbound email delivery for in-app notifications.
 *
 * Reuses the same query logic as `getNotifications()` but is org-and-user
 * neutral — it pulls per-org notifications, fans them out to every active
 * member of the org, checks each member's per-type opt-in flag, dedupes via
 * `NotificationEmailLog`, and sends through `sendEmail()`.
 *
 * Called by `/api/cron/notifications` on a fixed cadence (e.g. every 15
 * minutes). Safe to call repeatedly — the log table guarantees one email per
 * (user, notificationKey).
 *
 * NOT used for the `pending_invitation` notification — that already has a
 * dedicated email on creation (`auth.ts` sends the invite link directly).
 * Re-emailing pending invitations from here would just be noise.
 */

import { createId } from "@paralleldrive/cuid2";
import { prisma } from "@/lib/prisma";
import { getConvexClient } from "@/lib/convex-client";
import { api } from "../../convex/_generated/api";
import { sendEmail } from "@/lib/email";
import { getModelMap } from "@/lib/models-read";
import { getProjectsByOrg } from "@/lib/projects-read";
import { getAssetsByOrg } from "@/lib/assets-read";
import { getMaintenanceRecordsByOrg, overdueMaintenanceRecords } from "@/lib/maintenance-read";
import { getMaintenanceAssetLinksByRecordIds } from "@/lib/maintenance-record-asset-read";
import {
  getCrewAssignmentsByOrg,
  getCrewTimeEntriesByOrg,
  countAssignmentsByStatus,
  countTimeEntriesByStatus,
} from "@/lib/crew-scheduling-read";
import { env } from "@/env";
import {
  flaggedAssetEmail,
  incidentReportEmail,
  overdueMaintenanceEmail,
  overdueReturnEmail,
  pendingOffersEmail,
  pendingTimesheetsEmail,
  quoteExpiringEmail,
  upcomingProjectEmail,
} from "@/lib/notification-emails";
import { hasPermission } from "@/lib/permissions";
import {
  NOTIFICATION_PREFERENCE_DEFAULTS,
  NOTIFICATION_TYPE_TO_PREFERENCE,
  type NotificationPreferenceValues,
} from "@/lib/validations/notification-preferences";
import { getUserNotificationPreferenceMap } from "@/lib/user-notification-preferences-read";
import { mapWithConcurrency, runWithConcurrency } from "@/lib/concurrency";

interface OrgRecipient {
  userId: string;
  email: string;
  name: string;
  role: string;
  preferences: NotificationPreferenceValues;
}

interface BuildContext {
  organizationId: string;
  organizationName: string;
  appBaseUrl: string;
  now: Date;
  /** 3-day-out cutoff for upcoming projects. */
  soon: Date;
}

interface NotificationToSend {
  key: string;
  type: keyof typeof NOTIFICATION_TYPE_TO_PREFERENCE;
  /** Restricts which recipients are even candidates for THIS notification.
   *  Omitted = every active member, unchanged from before (#1225, D4). A
   *  quote nudge names a client and a dollar total in the subject line, so
   *  it's the one type gated on invoice:read; every other type stays open. */
  audience?: (recipient: OrgRecipient) => boolean;
  build: (recipient: OrgRecipient, ctx: BuildContext) => { subject: string; html: string };
}

export interface SendNotificationEmailsResult {
  orgsProcessed: number;
  candidates: number;
  sent: number;
  skippedAlreadySent: number;
  skippedOptOut: number;
  errors: { recipient: string; key: string; message: string }[];
}

async function loadOrgRecipients(organizationId: string): Promise<OrgRecipient[]> {
  // Member + User stay on Prisma (Better Auth); the per-user notification
  // preferences are now CONVEX-ONLY (bucket-2 Phase B). Load the eligible members
  // first, then resolve each user's preferences from the Convex copy in one batch
  // (defaults applied for users with no row).
  const members = await prisma.member.findMany({
    where: { organizationId },
    include: {
      user: {
        select: {
          id: true,
          name: true,
          email: true,
          banned: true,
        },
      },
    },
  });

  const eligible = members.filter((m) => m.user.email && !m.user.banned);
  // getUserNotificationPreferenceMap returns an entry for every requested userId
  // (defaults applied for users with no Convex row), so the get() never misses.
  const prefMap = await getUserNotificationPreferenceMap(
    eligible.map((m) => m.user.id),
  );

  return eligible.map((m) => ({
    userId: m.user.id,
    email: m.user.email,
    name: m.user.name || m.user.email,
    role: m.role,
    preferences: prefMap.get(m.user.id) ?? { ...NOTIFICATION_PREFERENCE_DEFAULTS },
  }));
}

async function buildOrgNotifications(ctx: BuildContext): Promise<NotificationToSend[]> {
  const { organizationId, now, soon } = ctx;
  const out: NotificationToSend[] = [];

  const modelMap = await getModelMap(organizationId);

  // 1. Overdue maintenance
  // maintenanceRecord is Convex-only (Phase C). Read the org's records, replicate
  // the old `where` through the ONE overdue rule (`overdueMaintenanceRecords`: SCHEDULED / IN_PROGRESS with the
  // scheduled DAY before today) + `take: 50` in JS. The maintenanceRecordAsset join + assets live in Convex.
  const overdueMaintenance = overdueMaintenanceRecords(await getMaintenanceRecordsByOrg(organizationId), now).slice(0, 50);

  const overdueRecordIds = overdueMaintenance.map((m) => m.id);
  const overdueLinks = await getMaintenanceAssetLinksByRecordIds(overdueRecordIds);
  const overdueAssets = await getAssetsByOrg(organizationId);
  const overdueAssetMap = new Map(overdueAssets.map((a) => [a.id, a]));
  const overdueLinksByRecord = new Map<string, typeof overdueLinks>();
  for (const l of overdueLinks) {
    const arr = overdueLinksByRecord.get(l.maintenanceRecordId) ?? [];
    arr.push(l);
    overdueLinksByRecord.set(l.maintenanceRecordId, arr);
  }
  for (const m of overdueMaintenance) {
    const recordLinks = overdueLinksByRecord.get(m.id) ?? [];
    const first = recordLinks[0] ? overdueAssetMap.get(recordLinks[0].assetId) : undefined;
    const count = recordLinks.length;
    const firstModelName = first?.modelId ? modelMap.get(first.modelId)?.name : undefined;
    const desc = first
      ? count > 1
        ? `${first.assetTag} — ${firstModelName ?? first.assetTag} + ${count - 1} more overdue`
        : `${first.assetTag} — ${firstModelName ?? first.assetTag} is overdue`
      : `${m.title} is overdue`;
    out.push({
      key: `maint-${m.id}`,
      type: "overdue_maintenance",
      build: (recipient, c) =>
        overdueMaintenanceEmail({
          recipientName: recipient.name,
          orgName: c.organizationName,
          appBaseUrl: c.appBaseUrl,
          href: `/maintenance/${m.id}`,
          notificationKey: `maint-${m.id}`,
          title: m.title,
          description: desc,
          scheduledDate: m.scheduledDate?.toISOString() ?? null,
        }),
    });
  }

  // 2. Overdue returns
  const allProjects = await getProjectsByOrg(organizationId);
  const overdueProjectCandidates = allProjects
    .filter(
      (p) =>
        !p.isTemplate &&
        (p.status === "CHECKED_OUT" || p.status === "ON_SITE") &&
        p.rentalEndDate != null &&
        (p.rentalEndDate as number) < now.getTime(),
    )
    .slice(0, 50);

  if (overdueProjectCandidates.length > 0) {
    const overdueIds = overdueProjectCandidates.map((p) => p.id);
    // projectLineItem is Convex-only — fetch the candidate projects' lines and
    // group CHECKED_OUT counts by projectId in JS (replicates the groupBy).
    const checkedOutLines = await (await getConvexClient()).query(
      api.projectLineItems.listByProjectIds,
      { orgId: organizationId, projectIds: overdueIds },
    );
    const countMap = new Map<string, number>();
    for (const li of checkedOutLines) {
      if (li.status !== "CHECKED_OUT") continue;
      countMap.set(li.projectId, (countMap.get(li.projectId) ?? 0) + 1);
    }
    for (const p of overdueProjectCandidates) {
      const deployed = countMap.get(p.id) ?? 0;
      if (deployed <= 0) continue;
      out.push({
        key: `return-${p.id}`,
        type: "overdue_return",
        build: (recipient, c) =>
          overdueReturnEmail({
            recipientName: recipient.name,
            orgName: c.organizationName,
            appBaseUrl: c.appBaseUrl,
            href: `/projects/${p.id}`,
            notificationKey: `return-${p.id}`,
            projectNumber: p.projectNumber,
            projectName: p.name,
            rentalEndDate: p.rentalEndDate ? new Date(p.rentalEndDate as number).toISOString() : null,
            itemsDeployed: deployed,
          }),
      });
    }
  }

  // 3. Upcoming projects
  const upcomingProjects = allProjects
    .filter(
      (p) =>
        !p.isTemplate &&
        (p.status === "AWAITING_PAYMENT" || p.status === "CONFIRMED" || p.status === "PREPPING") &&
        p.rentalStartDate != null &&
        (p.rentalStartDate as number) >= now.getTime() &&
        (p.rentalStartDate as number) <= soon.getTime(),
    )
    .slice(0, 50);
  for (const p of upcomingProjects) {
    out.push({
      key: `upcoming-${p.id}`,
      type: "upcoming_project",
      build: (recipient, c) =>
        upcomingProjectEmail({
          recipientName: recipient.name,
          orgName: c.organizationName,
          appBaseUrl: c.appBaseUrl,
          href: `/projects/${p.id}`,
          notificationKey: `upcoming-${p.id}`,
          projectNumber: p.projectNumber,
          projectName: p.name,
          rentalStartDate: p.rentalStartDate ? new Date(p.rentalStartDate as number).toISOString() : null,
        }),
    });
  }

    // 6. Pending crew offers — aggregate, one email per day-bucket.
  const pendingOffers = countAssignmentsByStatus(
    await getCrewAssignmentsByOrg(organizationId),
    ["OFFERED"],
  );
  if (pendingOffers > 0) {
    const dayKey = now.toISOString().slice(0, 10);
    out.push({
      key: `crew-pending-offers:${dayKey}`,
      type: "pending_offers",
      build: (recipient, c) =>
        pendingOffersEmail({
          recipientName: recipient.name,
          orgName: c.organizationName,
          appBaseUrl: c.appBaseUrl,
          href: `/crew`,
          notificationKey: `crew-pending-offers:${dayKey}`,
          count: pendingOffers,
        }),
    });
  }

  // 7. Pending timesheets — aggregate, one email per day-bucket.
  const submittedTimesheets = countTimeEntriesByStatus(
    await getCrewTimeEntriesByOrg(organizationId),
    ["SUBMITTED"],
  );
  if (submittedTimesheets > 0) {
    const dayKey = now.toISOString().slice(0, 10);
    out.push({
      key: `crew-pending-timesheets:${dayKey}`,
      type: "pending_timesheets",
      build: (recipient, c) =>
        pendingTimesheetsEmail({
          recipientName: recipient.name,
          orgName: c.organizationName,
          appBaseUrl: c.appBaseUrl,
          href: `/crew/timesheets`,
          notificationKey: `crew-pending-timesheets:${dayKey}`,
          count: submittedTimesheets,
        }),
    });
  }

  // 8. Flagged assets.
  // projectLineItem is Convex-only — bounded read via the prepStatus index (up
  // to 50 flagged lines), not a whole-org scan. Asset tags + project headers
  // are resolved from Convex.
  const flagged = await (await getConvexClient()).query(
    api.projectLineItems.listFlagged,
    { orgId: organizationId, limit: 50 },
  );
  if (flagged.length > 0) {
    const assets = await getAssetsByOrg(organizationId);
    const assetTagMap = new Map(assets.map((a) => [a.id, a.assetTag]));
    const projectMap = new Map(allProjects.map((p) => [p.id, p]));
    for (const li of flagged) {
      const liModelName = li.modelId ? modelMap.get(li.modelId)?.name : undefined;
      const label = (li.assetId ? assetTagMap.get(li.assetId) : undefined) || liModelName || "Unknown";
      const reason = li.prepStatus === "FLAGGED_TT_OVERDUE" ? "T&T overdue" : "faulty";
      const proj = projectMap.get(li.projectId);
      out.push({
        key: `flagged-${li.id}`,
        type: "flagged_asset",
        build: (recipient, c) =>
          flaggedAssetEmail({
            recipientName: recipient.name,
            orgName: c.organizationName,
            appBaseUrl: c.appBaseUrl,
            href: `/warehouse/${li.projectId}`,
            notificationKey: `flagged-${li.id}`,
            assetLabel: label,
            reason,
            projectNumber: proj?.projectNumber ?? "",
            projectName: proj?.name ?? "",
          }),
      });
    }
  }

  // 9. Incident reports (GitHub #898, FEATUREDOCS/64) — maintenance records
  // created via "Report Issue" or an immediate check-item FAIL, still open.
  const incidentRecords = (await getMaintenanceRecordsByOrg(organizationId))
    .filter((m) => m.incidentType != null && m.status !== "COMPLETED" && m.status !== "CANCELLED")
    .slice(0, 50);
  if (incidentRecords.length > 0) {
    const incidentLinks = await getMaintenanceAssetLinksByRecordIds(incidentRecords.map((m) => m.id));
    const incidentAssets = await getAssetsByOrg(organizationId);
    const incidentAssetMap = new Map(incidentAssets.map((a) => [a.id, a]));
    const linksByRecord = new Map<string, typeof incidentLinks>();
    for (const l of incidentLinks) {
      const arr = linksByRecord.get(l.maintenanceRecordId) ?? [];
      arr.push(l);
      linksByRecord.set(l.maintenanceRecordId, arr);
    }
    for (const m of incidentRecords) {
      const recordLinks = linksByRecord.get(m.id) ?? [];
      const asset = recordLinks[0] ? incidentAssetMap.get(recordLinks[0].assetId) : undefined;
      const label = asset?.assetTag ?? m.title;
      out.push({
        key: `incident-${m.id}`,
        type: "incident_report",
        build: (recipient, c) =>
          incidentReportEmail({
            recipientName: recipient.name,
            orgName: c.organizationName,
            appBaseUrl: c.appBaseUrl,
            href: m.projectId ? `/warehouse/${m.projectId}` : `/maintenance/${m.id}`,
            notificationKey: `incident-${m.id}`,
            assetLabel: label,
            description: m.description ?? m.title,
          }),
      });
    }
  }

  // 10. Expiring quotes (#1225, D4 — invoice:read holders only). Dedupe key is
  // deliberately bucketed to "soon" | "expired", NOT per-day: a quote should
  // nudge at most twice in its life — once when the window opens, once when
  // it lapses — a daily key would email seven times for one quote.
  const expiringQuotes = await (await getConvexClient()).query(api.financeOrg.expiringForNotifications, {
    orgId: organizationId,
    now: now.getTime(),
  });
  for (const row of expiringQuotes) {
    // The quote rule (`validUntil < now`), from the read: a quote on its last day is not expired yet.
    const expired = row.expired;
    const bucket = expired ? "expired" : "soon";
    const key = `quote-expiring:${row.quoteId}:${bucket}`;
    out.push({
      key,
      type: "quote_expiring",
      audience: (r) => hasPermission(r.role, "invoice", "read"),
      build: (recipient, c) =>
        quoteExpiringEmail({
          recipientName: recipient.name,
          orgName: c.organizationName,
          appBaseUrl: c.appBaseUrl,
          href: `/projects/${row.projectId}?tab=finance`,
          notificationKey: key,
          projectNumber: row.projectNumber,
          clientName: row.clientName,
          version: row.version,
          total: row.total,
          daysLeft: row.daysLeft ?? 0,
          expired,
        }),
    });
  }

  return out;
}

/**
 * One (notification, recipient) pair — the audience/preference/dedupe gates,
 * then the send + log-write, or a bookkeeping bump if gated. Split out of
 * `sendNotificationEmails` purely to keep that loop under the complexity
 * budget (R-3.6); `alreadySent`/`result` are mutated in place.
 */
async function sendOneNotificationEmail(
  notif: NotificationToSend,
  recipient: OrgRecipient,
  ctx: BuildContext,
  orgId: string,
  alreadySent: Set<string>,
  result: SendNotificationEmailsResult,
): Promise<void> {
  if (notif.audience && !notif.audience(recipient)) return;
  result.candidates += 1;

  const prefField = NOTIFICATION_TYPE_TO_PREFERENCE[notif.type];
  if (!recipient.preferences[prefField]) {
    result.skippedOptOut += 1;
    return;
  }
  const dedupeKey = `${recipient.userId}::${notif.key}`;
  if (alreadySent.has(dedupeKey)) {
    result.skippedAlreadySent += 1;
    return;
  }

  try {
    const { subject, html } = notif.build(recipient, ctx);
    await sendEmail({ to: recipient.email, subject, html });
    await (await getConvexClient()).mutation(api.notificationEmailLogs.create, {
      id: createId(),
      organizationId: orgId,
      userId: recipient.userId,
      notificationKey: notif.key,
      sentAt: Date.now(),
    });
    alreadySent.add(dedupeKey);
    result.sent += 1;
  } catch (e) {
    result.errors.push({
      recipient: recipient.email,
      key: notif.key,
      message: e instanceof Error ? e.message : String(e),
    });
  }
}

/**
 * Run the email-send pass across every organization. Idempotent — uses
 * NotificationEmailLog to ensure a user is emailed about a given
 * notificationKey at most once.
 */
export async function sendNotificationEmails(): Promise<SendNotificationEmailsResult> {
  const result: SendNotificationEmailsResult = {
    orgsProcessed: 0,
    candidates: 0,
    sent: 0,
    skippedAlreadySent: 0,
    skippedOptOut: 0,
    errors: [],
  };

  const now = new Date();
  const soon = new Date(now.getTime() + 3 * 24 * 60 * 60 * 1000);

  // A cron sweep has no session, so it doesn't go through the identity
  // chokepoints that already refuse an archived org (#1075, A5) — filter
  // explicitly here, or an archived org's members keep getting notification
  // emails forever.
  const orgs = await prisma.organization.findMany({
    where: { archivedAt: null },
    select: { id: true, name: true },
  });

  for (const org of orgs) {
    result.orgsProcessed += 1;
    const ctx: BuildContext = {
      organizationId: org.id,
      organizationName: org.name,
      appBaseUrl: env.NEXT_PUBLIC_APP_URL,
      now,
      soon,
    };

    const [notifications, recipients] = await Promise.all([
      buildOrgNotifications(ctx),
      loadOrgRecipients(org.id),
    ]);
    if (notifications.length === 0 || recipients.length === 0) continue;

    // Pre-fetch existing log rows for these keys to avoid one query per pair.
    // notificationEmailLog is Convex-only (Phase C): list the org's logs and apply
    // the `notificationKey IN [...]` filter in JS.
    const keySet = new Set(notifications.map((n) => n.key));
    const existing = (await (await getConvexClient()).query(
      api.notificationEmailLogs.list,
      { orgId: org.id },
    )).filter((e) => keySet.has(e.notificationKey));
    const alreadySent = new Set(existing.map((e) => `${e.userId}::${e.notificationKey}`));

    for (const notif of notifications) {
      for (const recipient of recipients) {
        await sendOneNotificationEmail(notif, recipient, ctx, org.id, alreadySent, result);
      }
    }
  }

  return result;
}

/**
 * Lazily garbage-collect old log rows whose underlying notification key is
 * no longer active. Bounded by 30 days as a backstop so even keys we don't
 * see in the active set anymore eventually fall out.
 */
export async function pruneStaleNotificationEmailLogs(): Promise<number> {
  // notificationEmailLog is Convex-only (Phase C). The old deleteMany spanned every
  // org; the Convex `list` query is org-scoped, so iterate orgs (still in Postgres —
  // Better Auth), list each org's logs, and remove the ones older than the cutoff.
  const cutoffMs = Date.now() - 30 * 24 * 60 * 60 * 1000;
  const convex = await getConvexClient();
  const orgs = await prisma.organization.findMany({ select: { id: true } });

  // Process orgs with BOUNDED concurrency (not a bare Promise.all over every
  // org's logs at once): a platform with many orgs / huge log tables would
  // otherwise hold every row in memory and fan out unbounded requests, throttling
  // Convex and failing the scheduled prune. Read a batch of orgs' logs, delete
  // their stale rows (bounded), then move on.
  let count = 0;
  await mapWithConcurrency(
    orgs,
    async (org) => {
      const logs = await convex.query(api.notificationEmailLogs.list, { orgId: org.id });
      const staleIds = logs.filter((log) => (log.sentAt ?? 0) < cutoffMs).map((log) => log.id);
      await runWithConcurrency(
        staleIds.map((id) => () => convex.mutation(api.notificationEmailLogs.remove, { id })),
        20,
      );
      count += staleIds.length;
    },
    10,
  );
  return count;
}
