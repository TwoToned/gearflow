"use client";

import { ChevronDown } from "lucide-react";

import { formatCurrency } from "@/lib/formatters";
import type { InvoicingState } from "@/lib/project-invoicing-state";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { CanDo } from "@/components/auth/permission-gate";
import { cn } from "@/lib/utils";

/**
 * The words of the `Invoice ▾` menu items, with the hints the mockup prints
 * (`defaults to 25%`, `$19,701`). Pure derivation over `InvoicingState`: the
 * same two steps the Overview card reads (R-3.1) — never a second rule for
 * what can be raised.
 */
export function invoiceMenuItems(state: Pick<InvoicingState, "partialStep" | "remainingStep" | "notYetInvoiced">, depositPercent: number) {
  const items: { key: "partial" | "remaining"; label: string; hint: string }[] = [];
  if (state.partialStep.kind === "DEPOSIT") {
    items.push({ key: "partial", label: "Partial balance…", hint: `defaults to ${depositPercent}%` });
  }
  if (state.remainingStep.kind !== "NONE") {
    items.push({
      key: "remaining",
      label: "Remaining balance",
      hint: state.notYetInvoiced != null ? formatCurrency(state.notYetInvoiced) : "",
    });
  }
  return items;
}

/** `Invoice ▾`: the ONE entry that raises an invoice (Finance header, position tile, phone sticky bar). */
export function InvoiceMenu({
  state,
  depositPercent,
  onPartial,
  onRemaining,
  variant = "primary",
  className,
}: {
  state: Pick<InvoicingState, "partialStep" | "remainingStep" | "notYetInvoiced">;
  depositPercent: number;
  onPartial: () => void;
  onRemaining: () => void;
  variant?: "primary" | "line";
  className?: string;
}) {
  const items = invoiceMenuItems(state, depositPercent);
  if (items.length === 0) return null;
  return (
    <CanDo resource="invoice" action="create">
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button type="button" variant={variant} size="sm" className={cn(className)}>
            Invoice
            <ChevronDown className="size-3.5" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start">
          {items.map((it) => (
            <DropdownMenuItem key={it.key} onClick={it.key === "partial" ? onPartial : onRemaining}>
              <span>{it.label}</span>
              {it.hint ? <span className="ml-3 text-caption text-faint">{it.hint}</span> : null}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    </CanDo>
  );
}
