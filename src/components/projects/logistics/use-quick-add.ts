"use client";

/**
 * The Logistics `+ Add` menu's pick: create the service now with smart defaults (a
 * template's own defaults on top, a typed name as a Misc service), then open its sheet.
 */
import { toast } from "sonner";

import type { AddBarResult } from "@/components/ui/add-bar";
import { useProjectServiceWrites } from "@/hooks/use-project-service-writes";
import { dayLabel, defaultServiceDay, TYPE_WORDS, type ServiceType } from "@/lib/logistics-model";
import type { ProjectServiceFormValues } from "@/lib/validations/project-service";
import { isClientServiceType } from "../../../../convex/lib/serviceTypes";
import { parseResultId, type ServiceTemplateLite } from "./add-service";
import { refreshLogistics } from "./use-logistics-writes";

export interface QuickAddContext {
  projectId: string;
  address: string;
  latitude: number | null;
  longitude: number | null;
  /** Effective job window as `yyyy-MM-dd`. */
  window: { start: string; end: string };
  templates: (ServiceTemplateLite & Record<string, unknown>)[];
  /** The warehouse counter (default location) and Warehouse role, for client pick up / drop off. */
  counter?: { address: string; latitude: number | null; longitude: number | null } | null;
  warehouseRoleId?: string | null;
}

/** What a template contributes on top of the type's defaults (nothing without one). */
function templateDefaults(tpl?: Record<string, unknown>): Partial<ProjectServiceFormValues> {
  if (!tpl) return {};
  return {
    title: tpl.title as string,
    description: (tpl.description as string) ?? "",
    showOnDocuments: (tpl.showOnDocuments as boolean) ?? false,
    unitPrice: (tpl.defaultUnitPrice as number) || undefined,
    vehicleDescription: (tpl.defaultVehicle as string) ?? "",
    crewCountRequired: (tpl.defaultCrewCount as number) || undefined,
  };
}

/** Client pick up / drop off: at OUR counter, one Warehouse person, no charge, no truck. */
function clientValues(
  type: ServiceType,
  day: string,
  ctx: Pick<QuickAddContext, "counter" | "warehouseRoleId">,
  tpl?: Record<string, unknown>,
): ProjectServiceFormValues {
  return {
    type,
    title: TYPE_WORDS[type],
    date: day,
    endDate: day,
    address: ctx.counter?.address ?? "",
    latitude: ctx.counter?.latitude ?? null,
    longitude: ctx.counter?.longitude ?? null,
    showOnDocuments: false,
    quantity: 1,
    taxable: true,
    crewCountRequired: 1,
    crewRoleId: ctx.warehouseRoleId ?? "",
    ...templateDefaults(tpl),
  };
}

/** The create payload for a type (and optionally the template it came from). */
export function quickAddValues(
  type: ServiceType,
  ctx: Pick<QuickAddContext, "address" | "latitude" | "longitude" | "window" | "counter" | "warehouseRoleId">,
  tpl?: Record<string, unknown>,
): ProjectServiceFormValues {
  const day = defaultServiceDay(type, ctx.window);
  if (isClientServiceType(type)) return clientValues(type, day, ctx, tpl);
  return {
    type,
    title: TYPE_WORDS[type],
    date: day,
    endDate: day,
    address: ctx.address,
    latitude: ctx.latitude,
    longitude: ctx.longitude,
    showOnDocuments: false,
    quantity: 1,
    taxable: true,
    ...templateDefaults(tpl),
  };
}

/**
 * Picking a menu row: create the service now with the defaults, then open its sheet
 * (one action). The toast's Undo is the server's exact `undoCreateServiceNative` (ids
 * only; it refuses once the service was edited, crewed or linked).
 */
export function useQuickAdd(ctx: QuickAddContext, onOpenEditor: (serviceId: string) => void) {
  const svc = useProjectServiceWrites();

  async function add(r: AddBarResult): Promise<void> {
    const parsed = parseResultId(r.id);
    const tpl = "templateId" in parsed ? ctx.templates.find((t) => t.id === parsed.templateId) : undefined;
    const type: ServiceType | undefined = "type" in parsed ? parsed.type : "ownTitle" in parsed ? "MISC" : tpl?.type;
    if (!type) return;
    try {
      const values = quickAddValues(type, ctx, tpl);
      if ("ownTitle" in parsed) values.title = parsed.ownTitle;
      const created = await svc.create(ctx.projectId, values);
      refreshLogistics(ctx.projectId);
      onOpenEditor(created.id);
      toast.success("Added " + values.title + " · " + dayLabel(String(values.date)), {
        action: {
          label: "Undo",
          onClick: () => {
            svc.undoCreate(created).then(
              () => { refreshLogistics(ctx.projectId); toast.success("Undone · " + values.title + " removed"); },
              (e: unknown) => toast.error(errorMessage(e)),
            );
          },
        },
      });
    } catch (e) {
      toast.error(errorMessage(e));
    }
  }

  return { add };
}

/** A ConvexError's own words (its `data.message`), else the error's message. */
function errorMessage(e: unknown): string {
  const data = (e as { data?: { message?: string } | string }).data;
  if (typeof data === "string") return data;
  return data?.message ?? (e instanceof Error ? e.message : "Something went wrong");
}
