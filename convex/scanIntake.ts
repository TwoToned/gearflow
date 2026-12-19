import type { FilterBuilder } from 'convex/server';
import type { DataModel } from './_generated/dataModel';
import type { AgentOpsAnnotations } from './lib/agentOps';
import { v, ConvexError, type Infer } from 'convex/values';
import { mutation, query } from './_generated/server';
import { api } from './_generated/api';
import { getAuthContext, requireOrgPermission } from './lib/auth';
import type { MutationCtx, QueryCtx } from './_generated/server';
import { assetScanBlock, scanBlockWords } from './lib/smartScan';
import { classifyReplay, type ReplayUnit } from './lib/scanReplay';
export const agentOps: AgentOpsAnnotations = {
    verifyContext: { agentAccess: 'denied', reason: 'Device-local physical scan replay is bound to the capturing browser user; service and agent tokens are rejected.' },
    commit: { agentAccess: 'denied', reason: 'Device-local physical scan replay is bound to the capturing browser user; service and agent tokens are rejected.', offline: 'queue' },
    replayCheck: { agentAccess: 'denied', reason: 'Device-local physical scan replay is bound to the capturing browser user; service and agent tokens are rejected.' },
};
const scopeArgs = { orgId: v.string(), projectId: v.string(), expectedUserId: v.string(), operation: v.union(v.literal('deploy'), v.literal('return'), v.literal('prep')) };
type ScanOperation = 'deploy' | 'return' | 'prep';
async function verify(ctx: MutationCtx | QueryCtx, a: {
    orgId: string;
    projectId: string;
    expectedUserId: string;
    operation: ScanOperation;
}) {
    const auth = await getAuthContext(ctx);
    // expectedUserId confines replay to its captured identity; it NEVER grants authority.
    if (!auth || auth.kind !== 'user')
        throw new ConvexError('Scan replay requires a browser user identity.');
    if (auth.userId !== a.expectedUserId)
        throw new ConvexError('Scan identity changed. Sign in with the account that captured it.');
    await requireOrgPermission(ctx, a.orgId, 'warehouse', a.operation === 'return' ? 'check_in' : 'check_out');
    const project = await ctx.db.query('projects').withIndex('by_cuid', q => q.eq('id', a.projectId)).unique();
    if (!project || project.organizationId !== a.orgId)
        throw new ConvexError('Project not found');
    return auth.userId;
}
const conditionArg = v.union(v.literal('GOOD'), v.literal('DAMAGED'), v.literal('MISSING'));
type ScanCondition = 'GOOD' | 'DAMAGED' | 'MISSING';
type UnitLike = { status?: string; prepStatus?: string; returnCondition?: ScanCondition; checkedOutById?: string; checkedOutAt?: number; returnedById?: string; returnedAt?: number };

async function nameOf(ctx: QueryCtx, userId: string | undefined): Promise<string | null> {
    if (!userId) return null;
    const u = await ctx.db.query('users').withIndex('by_cuid', q => q.eq('id', userId)).unique();
    return u?.name ?? null;
}

/** The scanned serialised asset's unit on this project's live version, if any. */
async function liveUnitForAsset(ctx: QueryCtx, orgId: string, projectId: string, versionId: string, assetId: string): Promise<UnitLike | null> {
    const units = await ctx.db.query('projectLineItemUnits').withIndex('by_assetId', q => q.eq('assetId', assetId)).take(50);
    for (const u of units) {
        if (u.organizationId !== orgId) continue;
        const line = await ctx.db.query('projectLineItems').withIndex('by_cuid', q => q.eq('id', u.lineItemId)).unique();
        if (line && line.organizationId === orgId && line.projectId === projectId && line.versionId === versionId && line.status !== 'CANCELLED') return u;
    }
    return null;
}

/** A scanned kit's own line on this project's live version, if any (a kit line carries its status itself). */
async function liveKitLine(ctx: QueryCtx, orgId: string, projectId: string, versionId: string, kitId: string): Promise<UnitLike | null> {
    const line = await ctx.db.query('projectLineItems').withIndex('by_kitId', q => q.eq('kitId', kitId))
        .filter(q => q.and(q.eq(q.field('organizationId'), orgId), q.eq(q.field('projectId'), projectId), q.eq(q.field('versionId'), versionId), q.neq(q.field('isKitChild'), true))).first();
    return line ? { status: line.status, prepStatus: line.prepStatus } : null;
}

async function unitForTag(ctx: QueryCtx, orgId: string, projectId: string, versionId: string, tag: string): Promise<UnitLike | null> {
    const asset = await ctx.db.query('assets').withIndex('by_organizationId_assetTag', q => q.eq('organizationId', orgId).eq('assetTag', tag)).first();
    if (asset) return liveUnitForAsset(ctx, orgId, projectId, versionId, asset.id);
    const kit = await ctx.db.query('kits').withIndex('by_organizationId_assetTag', q => q.eq('organizationId', orgId).eq('assetTag', tag)).first();
    return kit ? liveKitLine(ctx, orgId, projectId, versionId, kit.id) : null;
}

async function replayUnit(ctx: QueryCtx, operation: ScanOperation, u: UnitLike | null): Promise<ReplayUnit | null> {
    if (!u) return null;
    const isReturn = operation === 'return';
    return {
        status: u.status ?? null,
        prepStatus: u.prepStatus ?? null,
        returnCondition: u.returnCondition ?? null,
        byName: await nameOf(ctx, isReturn ? u.returnedById : u.checkedOutById),
        at: (isReturn ? u.returnedAt : u.checkedOutAt) ?? null,
    };
}

/**
 * Before a saved scan is sent: has someone already done this online, or done it differently?
 * (`convex/lib/scanReplay.ts`). Read only; the write itself still goes through `commit`.
 */
export const replayCheck = query({
    args: { ...scopeArgs, raw: v.string(), condition: conditionArg },
    returns: v.union(
        v.object({ kind: v.literal('clear') }),
        v.object({ kind: v.literal('already'), words: v.string(), at: v.union(v.number(), v.null()) }),
        v.object({ kind: v.literal('conflict'), words: v.string(), at: v.union(v.number(), v.null()) }),
    ),
    handler: async (ctx, a) => {
        await verify(ctx, a);
        const tag = a.raw.trim();
        const project = await ctx.db.query('projects').withIndex('by_cuid', q => q.eq('id', a.projectId)).unique();
        if (!tag || tag.length > 512 || !project || project.organizationId !== a.orgId || !project.liveVersionId)
            return { kind: 'clear' as const };
        const unit = await unitForTag(ctx, a.orgId, a.projectId, project.liveVersionId, tag);
        return classifyReplay(a.operation, a.condition, await replayUnit(ctx, a.operation, unit));
    },
});

export const verifyContext = query({ args: scopeArgs, returns: v.boolean(), handler: async (ctx, a) => { await verify(ctx, a); return true; } });
const commitArgs = v.object({ ...scopeArgs, expectedVersionId: v.string(), operationId: v.string(), raw: v.string(), condition: v.union(v.literal('GOOD'), v.literal('DAMAGED'), v.literal('MISSING')), notes: v.string(), effect: v.object({ lineItemId: v.optional(v.string()), assetId: v.optional(v.string()), kitId: v.optional(v.string()), accessoryDecision: v.optional(v.union(v.literal("override"), v.literal("verified"), v.literal("all"))), includeAccessoryIds: v.optional(v.array(v.string())), skippedAccessories: v.optional(v.array(v.object({accessoryLineItemId:v.string(),tier:v.union(v.literal("DEFAULT"),v.literal("OPTIONAL")),reason:v.string()}))), kitDecision: v.optional(v.union(v.literal("all"), v.literal("verified"))), verifiedLineItemIds: v.optional(v.array(v.string())), containerId: v.optional(v.union(v.string(), v.null())) }) });
type CommitArgs = Infer<typeof commitArgs>;
type Common = { orgId: string; projectId: string; actor: { userId: string; userName: string }; now: number };

function validateScan(a: CommitArgs) {
    if (!a.operationId || a.operationId.length > 128 || !a.raw.trim() || a.raw.length > 512 || a.notes.length > 5000)
        throw new ConvexError('Invalid scan');
}

function baseFingerprint(a: CommitArgs) {
    return [a.projectId, a.expectedVersionId, a.operation, a.raw, a.condition, a.notes, a.effect.lineItemId ?? null, a.effect.assetId ?? null, a.effect.kitId ?? null, a.effect.kitDecision ?? null, a.effect.verifiedLineItemIds ?? null, a.effect.accessoryDecision ?? null, a.effect.includeAccessoryIds ?? null, a.effect.skippedAccessories ?? null];
}

function scanFingerprint(a: CommitArgs) {
    // A prep scan also binds the case it packs into. Deploy / return keep their exact pre-prep shape, so a
    // receipt written before prep existed still matches its own replay.
    const base = baseFingerprint(a);
    return JSON.stringify(a.operation === 'prep' ? [...base, a.effect.containerId ?? null] : base);
}

async function validateProjectVersion(ctx: MutationCtx, a: CommitArgs) {
    const project = await ctx.db.query('projects').withIndex('by_cuid', q => q.eq('id', a.projectId)).unique();
    if (!a.expectedVersionId || project?.liveVersionId !== a.expectedVersionId)
        throw new ConvexError('Project version changed. Review this saved scan.');
}

async function validateCapturedLine(ctx: MutationCtx, a: CommitArgs) {
    if (a.effect.lineItemId) {
        const line = await ctx.db.query('projectLineItems').withIndex('by_cuid', q => q.eq('id', a.effect.lineItemId!)).unique();
        if (!line || line.organizationId !== a.orgId || line.projectId !== a.projectId || line.versionId !== a.expectedVersionId)
            throw new ConvexError('Scan line does not belong to the expected project version');
    }
}

async function validatedKitParent(ctx: MutationCtx, a: CommitArgs) {
    const parent = a.effect.lineItemId && await ctx.db.query('projectLineItems').withIndex('by_cuid', q => q.eq('id', a.effect.lineItemId!)).unique();
    if (!parent || parent.kitId !== a.effect.kitId || parent.isKitChild)
        throw new ConvexError('Kit parent requires version-bound review');
    // Native whole-kit fulfillment resolves by kit identity. Refuse an
    // ambiguous live snapshot before any effects or receipt can commit.
    const candidates = await ctx.db.query('projectLineItems').withIndex('by_kitId', q => q.eq('kitId', a.effect.kitId!))
        .filter(q => q.and(q.eq(q.field('organizationId'), a.orgId), q.eq(q.field('projectId'), a.projectId), q.eq(q.field('versionId'), a.expectedVersionId), q.neq(q.field('isKitChild'), true))).take(2);
    if (candidates.length !== 1)
        throw new ConvexError('Ambiguous kit parents in this project version. Review duplicate allocations.');
    return parent;
}

async function validateKitChild(ctx: MutationCtx, a: CommitArgs, parentId: string, id: string) {
    let child = await ctx.db.query('projectLineItems').withIndex('by_cuid', q => q.eq('id', id)).unique();
    const seen = new Set<string>();
    while (child && child.id !== parentId) {
        if (seen.has(child.id) || child.organizationId !== a.orgId || child.projectId !== a.projectId || child.versionId !== a.expectedVersionId || !child.parentLineItemId)
            throw new ConvexError('Verified item is not in this kit version');
        seen.add(child.id);
        const ancestorId = child.parentLineItemId;
        child = await ctx.db.query('projectLineItems').withIndex('by_cuid', q => q.eq('id', ancestorId)).unique();
    }
    if (!child || id === parentId)
        throw new ConvexError('Verified item is not a kit child');
}

type AutoAdvance = { autoStatus: string | null; autoStatusAuditId: string | null };
const advance = (r: { autoStatus?: string | null; autoStatusAuditId?: string | null }): AutoAdvance => ({
    autoStatus: r.autoStatus ?? null,
    autoStatusAuditId: r.autoStatusAuditId ?? null,
});

async function returnVerifiedKitItems(ctx: MutationCtx, a: CommitArgs, common: Common, parentId: string): Promise<AutoAdvance> {
    const ids = [...new Set(a.effect.verifiedLineItemIds ?? [])];
    if (!ids.length)
        throw new ConvexError('No verified kit items selected');
    for (const id of ids)
        await validateKitChild(ctx, a, parentId, id);
    const res = await ctx.runMutation(api.warehouseWrites.checkInItems, { ...common, items: ids.map(lineItemId => ({ lineItemId, returnCondition: a.condition, notes: a.notes || undefined })), auditIds: ids.map((_, i) => `${a.operationId}:${i}`) });
    return advance(res);
}

/** The deploy gate's decision on a kit's own extras: the Leave rows are logged with their reasons and stay behind.
 *  A kit deploys whole, so it never narrows by `includeAccessoryIds` (that is the loose line's narrowing). */
async function kitLeaveList(ctx: MutationCtx, a: CommitArgs, common: Common): Promise<string[] | undefined> {
    if (!a.effect.accessoryDecision)
        return undefined;
    if (a.effect.accessoryDecision !== 'all' && a.effect.accessoryDecision !== 'override')
        throw new ConvexError('A kit takes Pack now or Leave per extra, not a verified-only deploy');
    if (a.effect.includeAccessoryIds?.length)
        throw new ConvexError('A kit deploys whole: leave extras behind instead of narrowing');
    await validateAccessories(ctx, a);
    const skipped = a.effect.skippedAccessories ?? [];
    if (a.effect.accessoryDecision === 'all' || skipped.length === 0)
        return undefined;
    await ctx.runMutation(api.warehouseWrites.logAccessoryCheckoutOverride, { ...common, parentName: a.effect.lineItemId!, skipped });
    return skipped.map((x) => x.accessoryLineItemId);
}

async function commitKit(ctx: MutationCtx, a: CommitArgs, common: Common): Promise<AutoAdvance> {
    const parent = await validatedKitParent(ctx, a);
    if (a.operation === 'return' && a.effect.kitDecision === 'verified') {
        return await returnVerifiedKitItems(ctx, a, common, parent.id);
    }
    else {
        if (a.operation === 'return' && a.effect.kitDecision !== 'all')
            throw new ConvexError('Kit requires review decision');
        if (a.operation === 'deploy')
            return advance(await ctx.runMutation(api.warehouseWrites.checkOutKit, { ...common, kitId: a.effect.kitId!, notes: a.notes || undefined, leaveAccessoryLineIds: await kitLeaveList(ctx, a, common), auditId: a.operationId }));
        else
            return advance(await ctx.runMutation(api.warehouseWrites.checkInKit, { ...common, kitId: a.effect.kitId!, returnCondition: a.condition, notes: a.notes || undefined, auditId: a.operationId }));
    }
}

async function validateAccessories(ctx: MutationCtx, a: CommitArgs) {
    if (a.operation !== 'deploy')
        throw new ConvexError('Accessory decision requires deploy');
    // Validate each requested identity without loading or truncating siblings.
    const inScope = (q: FilterBuilder<DataModel['projectLineItems']>) => q.and(q.eq(q.field('parentLineItemId'), a.effect.lineItemId!), q.eq(q.field('organizationId'), a.orgId), q.eq(q.field('projectId'), a.projectId), q.eq(q.field('versionId'), a.expectedVersionId), q.eq(q.field('childKind'), 'ACCESSORY'));
    for (const id of a.effect.includeAccessoryIds ?? []) {
        const accessory = await ctx.db.query('projectLineItems').withIndex('by_assetId', q => q.eq('assetId', id)).filter(inScope).first()
            ?? await ctx.db.query('projectLineItems').withIndex('by_bulkAssetId', q => q.eq('bulkAssetId', id)).filter(inScope).first();
        if (!accessory)
            throw new ConvexError('Accessory is outside the captured parent version');
    }
    for (const skipped of a.effect.skippedAccessories ?? []) {
        const accessory = await ctx.db.query('projectLineItems').withIndex('by_cuid', q => q.eq('id', skipped.accessoryLineItemId)).filter(inScope).first();
        if (!accessory)
            throw new ConvexError('Skipped accessory is outside the captured parent version');
    }
}

async function commitLine(ctx: MutationCtx, a: CommitArgs, common: Common): Promise<AutoAdvance> {
    if (a.effect.accessoryDecision) {
        await validateAccessories(ctx, a);
        if (a.effect.accessoryDecision === 'override')
            await ctx.runMutation(api.warehouseWrites.logAccessoryCheckoutOverride, { ...common, parentName: a.effect.lineItemId!, skipped: a.effect.skippedAccessories ?? [] });
    }
    const item = { lineItemId: a.effect.lineItemId!, assetId: a.effect.assetId, includeAccessoryIds: a.effect.includeAccessoryIds, notes: a.notes || undefined };
    const res = a.operation === 'deploy'
        ? await ctx.runMutation(api.warehouseWrites.checkOutItems, { ...common, items: [item], includeAccessories: true, auditIds: [a.operationId] })
        : await ctx.runMutation(api.warehouseWrites.checkInItems, { ...common, items: [{ ...item, returnCondition: a.condition }], auditIds: [a.operationId] });
    return advance(res);
}

/**
 * An offline Pick scan (the smart scanner, FEATUREDOCS/12): pack ONE unit into the case it was scanned into,
 * through the same browser-direct write the online pick uses (`checkRecordWrites.completeCheckAndPack`, with
 * no checks). The unit's block rule is `assetScanBlock` (status, test & tag) — the same rule the camera's card
 * read — so a scan saved on a phone with no signal can never pack a unit the online scan would have refused;
 * the prep core still runs its own kit-borrow, conflict and accessory guards. A kit or a borrow needs a
 * decision on the job list, so it never reaches here.
 */
/** The scanned unit may be packed: ours, and not blocked by its status or test & tag (`assetScanBlock`). */
async function assertPrepUnitAllowed(ctx: MutationCtx, orgId: string, assetId: string) {
    const asset = await ctx.db.query('assets').withIndex('by_cuid', q => q.eq('id', assetId)).unique();
    if (!asset || asset.organizationId !== orgId)
        throw new ConvexError('Asset not found');
    const tt = (await ctx.db.query('testTagAssets').withIndex('by_organizationId_assetId', q => q.eq('organizationId', orgId).eq('assetId', asset.id)).take(5))
        .filter(t => t.isActive !== false).sort((x, y) => (y.updatedAt ?? 0) - (x.updatedAt ?? 0))[0] ?? null;
    const block = assetScanBlock(asset, tt, null);
    if (block)
        throw new ConvexError(`${asset.assetTag}: ${scanBlockWords(block)}`);
}

/** The captured case is on the captured version of this project (`by_cuid` is global). */
async function assertCaseOnVersion(ctx: MutationCtx, a: CommitArgs, containerId: string) {
    const box = await ctx.db.query('projectContainers').withIndex('by_cuid', q => q.eq('id', containerId)).unique();
    const onVersion = box && box.organizationId === a.orgId && box.projectId === a.projectId && box.versionId === a.expectedVersionId;
    if (!onVersion)
        throw new ConvexError('Case is not on this project version');
}

async function commitPrep(ctx: MutationCtx, a: CommitArgs, common: Common): Promise<AutoAdvance> {
    if (a.effect.kitId || a.effect.accessoryDecision || a.effect.kitDecision)
        throw new ConvexError('This scan needs a decision on the job list');
    if (a.effect.assetId)
        await assertPrepUnitAllowed(ctx, a.orgId, a.effect.assetId);
    if (a.effect.containerId)
        await assertCaseOnVersion(ctx, a, a.effect.containerId);
    const res = await ctx.runMutation(api.checkRecordWrites.completeCheckAndPack, {
        orgId: a.orgId, projectId: a.projectId, lineItemId: a.effect.lineItemId!,
        ...(a.effect.assetId ? { assetId: a.effect.assetId } : {}),
        ...(a.effect.containerId !== undefined ? { containerId: a.effect.containerId } : {}),
        ...(a.effect.includeAccessoryIds ? { includeAccessoryIds: a.effect.includeAccessoryIds } : {}),
        checks: [], maintenancePlan: [], incidentPlan: [], auditId: a.operationId, now: common.now, actor: common.actor,
    });
    return { autoStatus: res.autoStatus ?? null, autoStatusAuditId: null };
}

export const commit = mutation({
    args: commitArgs.fields,
    returns: v.object({ confirmed: v.literal(true), autoStatus: v.optional(v.union(v.string(), v.null())), autoStatusAuditId: v.optional(v.union(v.string(), v.null())) }),
    handler: async (ctx, a): Promise<{
        confirmed: true;
        autoStatus?: string | null;
        autoStatusAuditId?: string | null;
    }> => {
        const userId = await verify(ctx, a);
        validateScan(a);
        const fingerprint = scanFingerprint(a);
        const prior = await ctx.db.query('scanReceipts').withIndex('by_orgId_and_userId_and_operationId', q => q.eq('orgId', a.orgId).eq('userId', userId).eq('operationId', a.operationId)).unique();
        if (prior) {
            if (prior.fingerprint !== fingerprint)
                throw new ConvexError('Operation ID already belongs to a different scan');
            return { confirmed: true };
        }
        await validateProjectVersion(ctx, a);
        await validateCapturedLine(ctx, a);
        const common = { orgId: a.orgId, projectId: a.projectId, actor: { userId, userName: userId }, now: Date.now() };
        // Nested mutations are subtransactions of this transaction. Fulfillment, its
        // permission/conflict gates, audit and the receipt either all commit or roll back.
        let adv: AutoAdvance;
        if (a.operation === 'prep' && a.effect.lineItemId)
            adv = await commitPrep(ctx, a, common);
        else if (a.operation === 'prep')
            throw new ConvexError('Scan requires review before committing');
        else if (a.effect.kitId)
            adv = await commitKit(ctx, a, common);
        else if (a.effect.lineItemId)
            adv = await commitLine(ctx, a, common);
        else
            throw new ConvexError('Scan requires review before committing');
        await ctx.db.insert('scanReceipts', { orgId: a.orgId, userId, projectId: a.projectId, operationId: a.operationId, fingerprint, confirmedAt: Date.now() });
        // The status the server advanced on its own (#1160); omitted when none, and on replay.
        return adv.autoStatus ? { confirmed: true, ...adv } : { confirmed: true };
    }
});
