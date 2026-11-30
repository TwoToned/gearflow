import { Download, Printer } from "lucide-react";

import { addDays } from "@/lib/crew-planner";
import type { ActionItem } from "@/lib/primitives/types";

/**
 * The planner's reporting verbs on the page ⋯ (spec §9h.2): `Export this week` (the server's own timesheet CSV,
 * which decides the pay columns, for the week on screen) and `Print`. Pure: the surface passes what to do.
 */
export function plannerReportingItems(week: string, deps: { openCsv: (url: string) => void; print: () => void }): ActionItem[] {
  return [
    {
      key: "export-week",
      label: "Export this week",
      group: "reporting",
      icon: Download,
      onSelect: () => deps.openCsv(`/api/crew/timesheet?${new URLSearchParams({ dateFrom: week, dateTo: addDays(week, 6) })}`),
    },
    { key: "print", label: "Print", group: "reporting", icon: Printer, onSelect: deps.print },
  ];
}
