/**
 * What a scan of a serialised kit member means on ONE job (kit-borrow design). Pure and UX-only: the server guards
 * (`assertSerialisedAssetMayJoinLine`) stay the authority, and a borrow is only ever STARTED by an explicit
 * `borrowFromKit: true` after the packer confirms. A unit already on a loose line of this job is just a normal unit.
 */
export type KitMemberScanStage = "pick" | "prepped" | "out" | "returned";

export interface KitMemberScanLine {
  id: string;
  modelId?: string | null;
  kitId?: string | null;
  isKitChild?: boolean | null;
  quantity: number;
  /** The line's own serialised-units-taken figure (`assignedQuantity`): room = quantity above it. */
  assignedQuantity?: number | null;
  status?: string | null;
}

export interface KitMemberScanUnit {
  lineItemId: string;
  status?: string | null;
  prepStatus?: string | null;
  /** Set only on a unit that holds this asset on ANOTHER job away from its kit (`lookupAssetForScan` enriches it). */
  projectNumber?: string | number | null;
}

export type KitMemberScanResult =
  | { kind: "verifyKitMember" }
  | { kind: "loose"; lineItemId: string }
  | { kind: "borrow"; lineItemId: string }
  | { kind: "refuse"; text: string };

const KIT_MEMBER_NOT_ON_JOB = (kitTag: string | null | undefined) =>
  `This asset is in a kit${kitTag ? ` (${kitTag})` : ""} not on this job.`;

/** Does a (non-cancelled) line of this job carry this kit? */
export function kitOnJob(lines: ReadonlyArray<Pick<KitMemberScanLine, "kitId" | "isKitChild" | "status">>, kitId: string): boolean {
  return lines.some((l) => l.kitId === kitId && !l.isKitChild && l.status !== "CANCELLED");
}

export function kitMemberScan(input: {
  asset: { id: string; modelId: string; kitId: string; assetTag?: string };
  kitTag?: string | null;
  kitOnJob: boolean;
  lines: KitMemberScanLine[];
  unitsForAsset: KitMemberScanUnit[];
  stage: KitMemberScanStage;
}): KitMemberScanResult {
  const { asset, lines, unitsForAsset, stage } = input;
  const live = lines.filter((l) => l.status !== "CANCELLED");
  // Held on ANOTHER job away from its kit: refused up front, whatever else is true (a pick would only fail after the confirm).
  const elsewhere = unitsForAsset.find((u) => u.projectNumber != null && u.projectNumber !== "");
  if (elsewhere) return { kind: "refuse", text: `${asset.assetTag ?? "This asset"} is on job #${elsewhere.projectNumber}` };
  if (input.kitOnJob) return { kind: "verifyKitMember" };
  const lineIds = new Set(live.map((l) => l.id));
  const here = unitsForAsset.find((u) => u.status !== "CANCELLED" && lineIds.has(u.lineItemId));
  if (here) return { kind: "loose", lineItemId: here.lineItemId };
  if (stage === "pick") {
    const line = live
      .filter((l) => l.modelId === asset.modelId && !l.kitId && !l.isKitChild && l.quantity > (l.assignedQuantity ?? 0))
      .at(0);
    if (line) return { kind: "borrow", lineItemId: line.id };
  }
  return { kind: "refuse", text: KIT_MEMBER_NOT_ON_JOB(input.kitTag) };
}
