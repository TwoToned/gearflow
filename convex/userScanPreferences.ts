import { v, ConvexError } from "convex/values";
import type { MutationCtx } from "./_generated/server";
import { getAuthContext, isMemberAuth, requireSelfScope, resolveActor } from "./lib/auth";
import { assertWritesEnabled } from "./lib/writeGuard";
import { enforceBrowserWriteLimit } from "./lib/rateLimiter";
import { writeActivityLog } from "./lib/audit";
import type { AgentOpsAnnotations } from "./lib/agentOps";
import { query, mutation } from "./lib/functions";

/**
 * The scanner run's remembered settings for ONE member in ONE org (scanner plan §6b, Phase 5): the check timing
 * (`ask` / `inline` / `batch`, the toolbar's own `ScanCheckMode`) and the Accessories chip
 * (`ask` / `defaults` / `all` / `item`, `ScanAccessoryChoice`). At most one row per (org, user); both ids come from the
 * VERIFIED token, never an arg (the `dashboardLayouts` shape). An absent field means "not chosen": the check timing
 * then starts on `ask`, the accessory chip on the org's `scanAccessoryDefault` (`Use the office default` clears it).
 * The active case and `Check only` are deliberately NOT here: they reset when the camera closes.
 */

const checkMode = v.union(v.literal("ask"), v.literal("inline"), v.literal("batch"));
const accessoryChoice = v.union(v.literal("ask"), v.literal("defaults"), v.literal("all"), v.literal("item"));

const prefsShape = v.object({ checkMode: v.optional(checkMode), accessoryChoice: v.optional(accessoryChoice) });

function assertSameOrg(clientOrgId: string | undefined, tokenOrgId: string): void {
  if (clientOrgId !== undefined && clientOrgId !== tokenOrgId) {
    throw new ConvexError("Forbidden: organization mismatch.");
  }
}

/** A field's next value: left out = unchanged, `null` = cleared. */
function nextValue<T>(current: T | undefined, given: T | null | undefined): T | undefined {
  return given === undefined ? current : (given ?? undefined);
}

/** The verified member writing their own row: both ids from the token, the client-named org checked against it. */
async function requireMember(ctx: MutationCtx, clientOrgId: string | undefined): Promise<{ organizationId: string; userId: string }> {
  const auth = await getAuthContext(ctx);
  if (!isMemberAuth(auth)) throw new ConvexError("Unauthorized: a signed-in user is required.");
  if (!auth.orgId) throw new ConvexError("Forbidden: no active organization.");
  assertSameOrg(clientOrgId, auth.orgId);
  await requireSelfScope(ctx, "write");
  return { organizationId: auth.orgId, userId: auth.userId };
}

/** The caller's own remembered scanner settings in their ACTIVE org, or `null` before any is saved. */
export const get = query({
  returns: v.union(prefsShape, v.null()),
  args: { orgId: v.optional(v.string()) },
  handler: async (ctx, { orgId }) => {
    const auth = await getAuthContext(ctx);
    if (!isMemberAuth(auth) || !auth.orgId) return null;
    assertSameOrg(orgId, auth.orgId);
    await requireSelfScope(ctx, "read");
    const row = await ctx.db
      .query("userScanPreferences")
      .withIndex("by_organizationId_userId", (q) => q.eq("organizationId", auth.orgId as string).eq("userId", auth.userId))
      .first();
    if (!row) return null;
    return { checkMode: row.checkMode, accessoryChoice: row.accessoryChoice };
  },
});

/**
 * Remember one or both settings. A field left out is unchanged; `null` clears it (back to `ask` / the office
 * default). One audit row per change, recording before and after, so a member's preference history is readable.
 */
export const setNative = mutation({
  returns: v.object({ ok: v.boolean() }),
  args: {
    id: v.string(),
    auditId: v.string(),
    orgId: v.optional(v.string()),
    now: v.number(),
    checkMode: v.optional(v.union(checkMode, v.null())),
    accessoryChoice: v.optional(v.union(accessoryChoice, v.null())),
  },
  handler: async (ctx, a) => {
    await assertWritesEnabled(ctx, "user-scan-preferences");
    await enforceBrowserWriteLimit(ctx);
    const { organizationId, userId } = await requireMember(ctx, a.orgId);
    const existing = await ctx.db
      .query("userScanPreferences")
      .withIndex("by_organizationId_userId", (q) => q.eq("organizationId", organizationId).eq("userId", userId))
      .first();
    const before = { checkMode: existing?.checkMode, accessoryChoice: existing?.accessoryChoice };
    const after = { checkMode: nextValue(before.checkMode, a.checkMode), accessoryChoice: nextValue(before.accessoryChoice, a.accessoryChoice) };
    if (after.checkMode === before.checkMode && after.accessoryChoice === before.accessoryChoice) return { ok: true };
    if (existing) {
      await ctx.db.replace(existing._id, { id: existing.id, organizationId, userId, ...after, updatedAt: a.now });
    } else {
      await ctx.db.insert("userScanPreferences", { id: a.id, organizationId, userId, ...after, updatedAt: a.now });
    }
    const actor = await resolveActor(ctx, { userId, userName: userId });
    await writeActivityLog(ctx, {
      id: a.auditId,
      organizationId,
      action: "UPDATE",
      entityType: "userScanPreferences",
      entityId: existing?.id ?? a.id,
      entityName: "Scanner settings",
      userId: actor.userId,
      userName: actor.userName,
      summary: "Changed their scanner settings",
      details: { before, after },
      createdAt: a.now,
    });
    return { ok: true };
  },
});

/** Personal-scope (self:read / self:write) scanner preference: no domain effect, so `low`. */
export const agentOps: AgentOpsAnnotations = {
  get: { summary: "Get the caller's own remembered scanner settings (check timing, accessory choice).", danger: "low", mcpTier: 3 },
  setNative: { summary: "Remember the caller's own scanner settings (check timing, accessory choice); null clears one.", danger: "low", mcpTier: 3 },
};
