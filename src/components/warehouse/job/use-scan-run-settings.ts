"use client";

import { useState } from "react";
import { useMutation } from "convex/react";
import { createId } from "@paralleldrive/cuid2";
import { useAuthedQuery } from "@/hooks/use-authed-query";
import { useOrganization } from "@/hooks/use-organization";
import type { ScanAccessoryChoice } from "@/lib/scan-accessory-choice";
import {
  effectiveAccessoryChoice, effectiveCheckMode, hasOwnAccessoryChoice, officeAccessoryDefault, type ScanCheckTiming,
} from "@/lib/scan-run-settings";
import { api } from "../../../../convex/_generated/api";

/**
 * The scanner run's remembered chips (scanner plan §6b): check timing and Accessories, saved per user per org
 * (`userScanPreferences`), the accessory default per org (Settings → Assets). A change shows at once and is saved in
 * the background; a failed save only means it isn't remembered next time, so it never blocks the scan.
 */
export function useScanRunSettings(orgId: string | undefined) {
  const saved = useAuthedQuery(api.userScanPreferences.get, orgId ? { orgId } : "skip");
  const { data: org } = useOrganization(orgId);
  const save = useMutation(api.userScanPreferences.setNative);
  const [localCheck, setLocalCheck] = useState<ScanCheckTiming | undefined>(undefined);
  const [localAcc, setLocalAcc] = useState<ScanAccessoryChoice | null | undefined>(undefined);

  const officeDefault = officeAccessoryDefault(org?.settings?.scanAccessoryDefault);
  const remember = (args: { checkMode?: ScanCheckTiming | null; accessoryChoice?: ScanAccessoryChoice | null }) => {
    if (!orgId) return;
    void save({ id: createId(), auditId: createId(), orgId, now: Date.now(), ...args }).catch(() => undefined);
  };

  return {
    checkMode: effectiveCheckMode(localCheck, saved),
    setCheckMode: (m: ScanCheckTiming) => { setLocalCheck(m); remember({ checkMode: m }); },
    accessoryChoice: effectiveAccessoryChoice(localAcc, saved, officeDefault),
    setAccessoryChoice: (c: ScanAccessoryChoice) => { setLocalAcc(c); remember({ accessoryChoice: c }); },
    officeDefault,
    ownAccessoryChoice: hasOwnAccessoryChoice(localAcc, saved),
    useOfficeDefault: () => { setLocalAcc(null); remember({ accessoryChoice: null }); },
  };
}
