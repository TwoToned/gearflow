"use client";

import { gatePrefill, type ScanAccessoryChoice } from "@/lib/scan-accessory-choice";
import type { PromptVariant } from "@/components/warehouse/prompt-frame";
import type { LineItem } from "@/components/warehouse/warehouse-types";
import type { useDurableScanIntake } from "@/hooks/use-durable-scan-intake";
import { AccessoryVerifyDialog } from "./accessory-verify-dialog";
import { DeployGateDialog } from "./deploy-gate-dialog";
import { KitConfirmDialog } from "./kit-confirm-dialog";
import type { DeployGate } from "./use-deploy-gate";
import type { JobGates } from "./use-job-gates";
import type { LeaveScopeWrites } from "./use-leave-scope";
import type { CheckFlow, ReturnConditionValue, StageMutations } from "./job-types";

/**
 * The deploy-side questions (docs/designs/scanner-run-mode.md §5): the kit confirm, the accessory deploy gate and
 * `Deploy verified only`. A dialog with the camera closed, a card in the scanner's panel with it open, never a dialog
 * over the camera. ONE body each; every answer calls the handler the dialog always called.
 */
export function GateHost({ variant, gates, deploy, leaveScope, accessoryChoice, durable, kit }: {
  variant: PromptVariant;
  gates: JobGates;
  deploy: DeployGate;
  leaveScope: LeaveScopeWrites;
  accessoryChoice: ScanAccessoryChoice;
  durable: ReturnType<typeof useDurableScanIntake>;
  kit: {
    projectId: string; lineItems: LineItem[]; mutations: StageMutations; checkFlow: CheckFlow;
    check: { condition: ReturnConditionValue; notes: string }; invalidate: () => void;
  };
}) {
  const gate = gates.accessoryGate;
  const missing = gate ? [...gate.missingDefaults, ...gate.missingOptionals] : [];
  const gateParents = new Set(gate?.pendingCheckOutItems.map((i) => i.lineItemId) ?? []);
  const rows = missing.map((m) => ({
    id: m.accessoryLineItemId, name: m.accessoryName, parentName: m.parentName, tier: m.tier, officeNote: m.officeNote,
    sameModel: m.tier === "DEFAULT" ? leaveScope.sameModel(m, gateParents) : undefined,
  }));
  return (
    <>
      {gates.kitConfirm && (
        <KitConfirmDialog variant={variant} kit={gates.kitConfirm} onClose={gates.closeKitConfirm} durable={durable} {...kit} />
      )}
      {gate && (
        <DeployGateDialog
          key={missing.map((m) => m.accessoryLineItemId).join()}
          variant={variant}
          rows={rows}
          prefill={gatePrefill(accessoryChoice, rows)}
          onConfirm={async (decisions) => {
            if (await deploy.confirmAccessoryGate(decisions)) void leaveScope.apply(decisions, missing, gateParents);
          }}
          onCancel={() => gates.setAccessoryGate(null)}
        />
      )}
      {gates.accessoryVerifyConfirm && (
        <AccessoryVerifyDialog
          variant={variant} confirm={gates.accessoryVerifyConfirm} onClose={() => gates.setAccessoryVerifyConfirm(null)}
          durable={durable} runCheckOut={deploy.runCheckOut}
        />
      )}
    </>
  );
}
