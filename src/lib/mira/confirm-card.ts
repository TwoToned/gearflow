/**
 * What Mira's Confirm card prints (§6d.4): the operation as words and its
 * arguments as a short fact list, read straight off the pending call the server
 * stored. Presentation only: the card never builds a call, and the model never
 * gets a `confirm` argument (CLAUDE.md "Mira"). Confirming replays exactly the
 * stored operation + args server-side (`confirmMiraPendingAction`).
 */
export interface ConfirmFact {
  label: string;
  value: string;
}

const MAX_FACTS = 6;
const MAX_VALUE = 80;

/** `add_line_items` / `projects.updateStatus` -> `Add line items` / `Update status`. */
export function operationTitle(operation: string): string {
  const tail = operation.split(/[./]/).pop() ?? operation;
  const words = tail
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .trim()
    .toLowerCase();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : operation;
}

const labelOf = (key: string): string => operationTitle(key);

function valueOf(v: unknown): string | null {
  if (v == null) return null;
  if (typeof v === "string") return v.length > MAX_VALUE ? `${v.slice(0, MAX_VALUE - 1)}…` : v;
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  if (Array.isArray(v)) return `${v.length} item${v.length === 1 ? "" : "s"}`;
  return null;
}

/** The pending call's arguments as label / value rows: primitives and array counts only, ids last, capped. */
export function confirmFacts(args: Record<string, unknown>): ConfirmFact[] {
  const rows = Object.entries(args).flatMap(([k, v]) => {
    const value = valueOf(v);
    return value == null || value === "" ? [] : [{ label: labelOf(k), value, isId: /id$/i.test(k) }];
  });
  rows.sort((a, b) => Number(a.isId) - Number(b.isId));
  return rows.slice(0, MAX_FACTS).map(({ label, value }) => ({ label, value }));
}
