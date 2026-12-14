/**
 * Re-pack by scan on Prepped (docs/designs/scanner-run-mode.md Phase 1b, the owner's "middle" option): with re-pack
 * on, a scanned tag MOVES its prepped unit into the re-pack target instead of deploying it. Pure: it reads the job's
 * own live line items (the page's subscription) and says which units move; the write is the existing `moveUnits`
 * (`moveUnitsNative`, exact Undo), never a second move path.
 *
 * What one scan moves, by what was scanned:
 * - a serial unit: that unit, plus the accessory units travelling with it (not ones relocated to another case, the
 *   one rule `convex/lib/accessoryRelocation.ts`);
 * - a kit tag: the kit's prepped units, members and extras included (a kit moves whole, so a member's own tag refuses);
 * - a bulk bin: that line's prepped units not already in the target;
 * - an accessory's own tag: just it (a relocation, as a drag does).
 * Loose gear moves straight in; gear packed in ANOTHER case asks first (`ask`), so a stray scan never empties a case.
 */
import { sameScanTag } from "../../convex/lib/upcTagForms";
import { isRelocatedAccessoryUnit } from "../../convex/lib/accessoryRelocation";
import { isMoveableAtDeployStage, modelDisplayName, type LineItem } from "@/components/warehouse/warehouse-types";

type Unit = NonNullable<LineItem["units"]>[number];
/** A case id, or null for Loose. */
export type RepackTarget = string | null;

export type RepackPlan =
  /** Loose gear (or gear already where it goes, partly): move it now. */
  | { kind: "move"; unitIds: string[]; name: string }
  /** Packed in another case (or going to Loose out of one): ask before moving. */
  | { kind: "ask"; unitIds: string[]; name: string; from: string }
  /** Already in the target. */
  | { kind: "here"; name: string }
  | { kind: "refuse"; tone: "warning" | "error"; text: string };

interface Found { line: LineItem; parent: LineItem | null }

/** Every line, children included, with its parent line. */
function walk(lines: readonly LineItem[], parent: LineItem | null = null): Found[] {
  return lines.flatMap((line) => [{ line, parent }, ...walk(line.childLineItems ?? [], line)]);
}

const isKitParent = (l: LineItem) => !!l.kitId && !l.isKitChild;
const isKitMember = (l: LineItem) => l.isKitChild && l.childKind !== "ACCESSORY";
const unitsOf = (l: LineItem) => (l.units ?? []).filter((u) => u.status !== "CANCELLED");

function deepUnits(l: LineItem): Unit[] {
  return [...unitsOf(l), ...(l.childLineItems ?? []).flatMap(deepUnits)];
}

/** Why a unit on this job can't be re-packed here, in the floor's words. */
function notPreppedText(u: Unit, name: string): string {
  if (u.status === "CHECKED_OUT") return `${name} is out. Receive it before re-packing.`;
  if (u.status === "RETURNED") return `${name} is back. Re-pack it on Returned.`;
  return `${name} isn't prepped yet. Prep it on To pick first.`;
}

/** The accessory units that travel with one serial parent unit: same parent asset, not relocated to another case. */
function travellingAccessories(line: LineItem, parent: Unit): Unit[] {
  const single = unitsOf(line).length === 1;
  return (line.childLineItems ?? [])
    .filter((c) => c.childKind === "ACCESSORY")
    .flatMap(unitsOf)
    .filter((a) => (a.parentUnitAssetId ? a.parentUnitAssetId === parent.assetId : single))
    .filter((a) => isMoveableAtDeployStage(a) && !isRelocatedAccessoryUnit(a, parent.containerId ?? null));
}

/** Where a set of units is now: the first packed case among them, else Loose. */
const placeOf = (units: readonly Unit[]): string | null => units.find((u) => u.containerId)?.containerId ?? null;

function decide(units: Unit[], name: string, target: RepackTarget, from: string | null, labelOf: (id: string) => string): RepackPlan {
  const moving = units.filter((u) => (u.containerId ?? null) !== target);
  if (moving.length === 0) return { kind: "here", name };
  const ids = units.map((u) => u.id);
  if (from !== null && from !== target) return { kind: "ask", unitIds: ids, name, from: labelOf(from) };
  return { kind: "move", unitIds: ids, name };
}

function kitPlan(line: LineItem, tag: string, target: RepackTarget, labelOf: (id: string) => string): RepackPlan {
  const name = `${tag} · ${line.kit?.name ?? modelDisplayName(line)}`;
  const all = deepUnits(line);
  const ready = all.filter(isMoveableAtDeployStage);
  if (ready.length === 0) {
    return { kind: "refuse", tone: "warning", text: all[0] ? notPreppedText(all[0], name) : `${name} isn't prepped yet. Prep it on To pick first.` };
  }
  return decide(ready, name, target, placeOf(unitsOf(line).filter(isMoveableAtDeployStage)) ?? placeOf(ready), labelOf);
}

function unitPlan(found: Found, unit: Unit, tag: string, target: RepackTarget, labelOf: (id: string) => string): RepackPlan {
  const { line, parent } = found;
  const name = `${tag} · ${modelDisplayName(line)}`;
  if (isKitMember(line)) {
    const kitTag = parent?.kit?.assetTag;
    return { kind: "refuse", tone: "warning", text: `${name} is part of a kit${kitTag ? `, ${kitTag}` : ""}. Scan the kit; it moves whole.` };
  }
  if (!isMoveableAtDeployStage(unit)) return { kind: "refuse", tone: "warning", text: notPreppedText(unit, name) };
  if (unit.bulkAssetId && !unit.assetId) {
    const bin = unitsOf(line).filter((u) => u.bulkAssetId === unit.bulkAssetId && isMoveableAtDeployStage(u));
    return decide(bin, name, target, placeOf(bin.filter((u) => (u.containerId ?? null) !== target)), labelOf);
  }
  const units = [unit, ...travellingAccessories(line, unit)];
  return decide(units, name, target, unit.containerId ?? null, labelOf);
}

const unitTag = (u: Unit) => u.asset?.assetTag ?? u.bulkAsset?.assetTag ?? null;

/** What a re-pack scan of `raw` does on this job. Case tags are the caller's (they set the target), never this. */
export function planRepackScan(
  raw: string,
  lineItems: readonly LineItem[],
  target: RepackTarget,
  labelOf: (id: string) => string,
): RepackPlan {
  const tag = raw.trim();
  const all = walk(lineItems);
  const kit = all.find(({ line }) => isKitParent(line) && line.kit && sameScanTag(tag, line.kit.assetTag));
  if (kit) return kitPlan(kit.line, kit.line.kit?.assetTag ?? tag, target, labelOf);
  for (const found of all) {
    const unit = unitsOf(found.line).find((u) => { const t = unitTag(u); return t != null && sameScanTag(tag, t); });
    if (unit) return unitPlan(found, unit, unitTag(unit) ?? tag, target, labelOf);
  }
  // No unit carries the tag: not on the job, or a serial line not prepped yet (its unit and tag only exist once prepped).
  return { kind: "refuse", tone: "warning", text: `${tag} isn't prepped on this job` };
}
