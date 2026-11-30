"use client";

import type { ReactNode } from "react";

import { SERVICE_STATUS_LABELS } from "@/lib/constants/services";
import { crewCellModel, type LogisticsService, type ServiceStatus } from "@/lib/logistics-model";
import { CrewCell, StatusMenu } from "./crew-ui";
import { serviceStatusValue } from "./service-rows";

const STATUSES: ServiceStatus[] = ["PLANNED", "CONFIRMED", "IN_PROGRESS", "COMPLETED", "CANCELLED"];

/**
 * The service row's desktop cell overrides: the crew cell (role tag, avatars ringed
 * by status, `3 of 4 · 1 needed`, `3 to offer`) and the status word as a menu. Both
 * are derived from the service (`crewCellModel`, `serviceStatusValue`): nothing is stored.
 * Without `onSetStatus` the caller cannot change status, so the word is plain.
 */
export function serviceCells(s: LogisticsService, opts: { onSetStatus?: (status: ServiceStatus) => void }): Record<string, ReactNode> {
  return {
    crew: <CrewCell model={crewCellModel(s)} />,
    status: (
      <StatusMenu
        status={serviceStatusValue(s)}
        options={STATUSES.filter((st) => st !== s.status).map((st) => ({ key: st, label: SERVICE_STATUS_LABELS[st] }))}
        onSelect={opts.onSetStatus ? (k) => opts.onSetStatus!(k as ServiceStatus) : undefined}
        label={`${s.title} status`}
      />
    ),
  };
}
