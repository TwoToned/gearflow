/** Durable device-local intake. No tenant data is read by the public offline shell. */
export interface ScanScope {
    orgId: string;
    userId: string;
    projectId: string;
    expectedVersionId?: string;
}
export type ScanEffect = {
    lineItemId?: string;
    assetId?: string;
    kitId?: string;
    accessoryDecision?: "override" | "verified" | "all";
    includeAccessoryIds?: string[];
    skippedAccessories?: Array<{ accessoryLineItemId: string; tier: "DEFAULT" | "OPTIONAL"; reason: string }>;
    kitDecision?: "all" | "verified";
    verifiedLineItemIds?: string[];
    /** Prep only: the case the unit packs into (absent = its planned case, null = loose). */
    containerId?: string | null;
};
export interface SavedScan extends ScanScope {
    id: string;
    raw: string;
    operation: 'deploy' | 'return' | 'prep';
    /** Prep only: the case that was active when the unit was scanned, captured with the scan (absent = planned case). */
    containerId?: string | null;
    condition: 'GOOD' | 'DAMAGED' | 'MISSING';
    notes: string;
    state: 'pending' | 'review' | 'failed' | 'confirmed';
    createdAt: number;
    error?: string;
    effect?: ScanEffect;
    /** Sent and found already done online (`Already checked out by Sam`): confirmed with no second write. */
    note?: string;
    /** Held because it clashes with what was done online (a different check-in condition): Discard keeps the online result. */
    conflict?: boolean;
}
export class ReviewScanError extends Error {}
/** The scan clashes with what someone did online; the online result stands until a person decides (FEATUREDOCS/87). */
export class ConflictScanError extends Error {}
export class PendingScanError extends Error {
}
function scanFailureMessage(error: unknown): string {
    return error instanceof Error ? error.message : 'Scan failed. Review before retrying.';
}
/** Where a failed send leaves the scan: pending (no signal), review, or failed (a clash is marked as one). */
function recordFailure(e: SavedScan, error: unknown) {
    e.state = error instanceof ReviewScanError ? 'review' : error instanceof PendingScanError ? 'pending' : 'failed';
    e.error = scanFailureMessage(error);
    if (error instanceof ConflictScanError)
        e.conflict = true;
    else
        delete e.conflict;
}
type Store = Pick<Storage, 'getItem' | 'setItem' | 'key' | 'length'> & Partial<Pick<Storage, 'removeItem'>>;
const prefix = 'flow.scan.v1:';
export const sameScanScope = (a: ScanScope, b: ScanScope) => a.orgId === b.orgId && a.userId === b.userId && a.projectId === b.projectId;
export class ScanIntake {
    private running = false;
    constructor(private storage: Store) { }
    private key(e: SavedScan) { return prefix + JSON.stringify([e.orgId, e.userId, e.projectId, e.operation, e.id]); }
    save(e: SavedScan) {
        try {
            this.storage.setItem(this.key(e), JSON.stringify(e));
        }
        catch {
            throw new Error('Scan not saved on this device. Keep the barcode in the field and retry; do not close this page.');
        }
    }
    capture(scope: ScanScope, operation: SavedScan['operation'], raw: string, condition: SavedScan['condition'], notes: string, containerId?: string | null) {
        if (!scope.orgId || !scope.userId || !scope.projectId)
            throw new Error('Sign in to the job before saving a scan.');
        const e: SavedScan = { ...scope, id: crypto.randomUUID(), operation, raw, condition, notes, state: 'pending', createdAt: Date.now(), ...(operation === 'prep' && containerId !== undefined ? { containerId } : {}) };
        this.save(e);
        return e;
    }
    list(scope: ScanScope): SavedScan[] {
        const rows: SavedScan[] = [];
        for (let i = 0; i < this.storage.length; i++) {
            const key = this.storage.key(i);
            if (!key?.startsWith(prefix))
                continue;
            const raw = this.storage.getItem(key);
            try {
                const e = JSON.parse(raw ?? 'null') as SavedScan;
                if (e && sameScanScope(e, scope) && this.key(e) === key && ['pending', 'review', 'failed', 'confirmed'].includes(e.state))
                    rows.push(e);
            }
            catch { /* An unrelated malformed record must not erase valid intake. */ }
        }
        return rows.sort((a, b) => a.createdAt - b.createdAt);
    }
    /** Remove a saved scan the server hasn't confirmed (a person chose to keep what was done online). */
    discard(scope: ScanScope, id: string): boolean {
        const e = this.list(scope).find(x => x.id === id && x.state !== 'confirmed');
        if (!e || !this.storage.removeItem)
            return false;
        this.storage.removeItem(this.key(e));
        return true;
    }
    async replay(scope: ScanScope, verified: () => Promise<boolean>, process: (entry: SavedScan) => Promise<void>, changed: () => void = () => { }) {
        if (this.running)
            return;
        this.running = true;
        try {
            while (true) {
                const e = this.list(scope).find(e => e.state === 'pending');
                if (!e)
                    break;
                // Revalidate immediately before EVERY operation; no global queue replay on login.
                if (!await verified())
                    break;
                try {
                    await process(e);
                    e.state = 'confirmed';
                    delete e.error;
                    delete e.conflict;
                }
                catch (error) {
                    recordFailure(e, error);
                    this.save(e);
                    changed();
                    if (e.state === 'pending')
                        break;
                    continue;
                }
                this.save(e);
                changed();
            }
        }
        finally {
            this.running = false;
        }
    }
}

function isWaitingFor(e: SavedScan, orgId?: string, userId?: string): boolean {
    const inScope = (orgId === undefined || e.orgId === orgId) && (userId === undefined || e.userId === userId);
    return inScope && e.state !== 'confirmed';
}

/**
 * Every scan this user saved in this org (or, with no scope, anyone on this device) that the server hasn't
 * confirmed yet, across jobs (offline mode's `Offline · 12 waiting`, and the sign-out warning). Reads only this device's storage; nothing is replayed from here, because a replay
 * needs its own job page and its gates (see `ScanIntake.replay`).
 */
export function waitingScans(storage: Pick<Storage, 'getItem' | 'key' | 'length'>, orgId?: string, userId?: string): SavedScan[] {
    const rows: SavedScan[] = [];
    for (let i = 0; i < storage.length; i++) {
        const key = storage.key(i);
        if (!key?.startsWith(prefix))
            continue;
        try {
            const e = JSON.parse(storage.getItem(key) ?? 'null') as SavedScan | null;
            if (e && isWaitingFor(e, orgId, userId))
                rows.push(e);
        }
        catch { /* an unrelated malformed record is skipped, as in list() */ }
    }
    return rows.sort((a, b) => a.createdAt - b.createdAt);
}
