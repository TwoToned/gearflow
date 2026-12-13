# Partial returns on the warehouse job page — design (short)

**Intent.** A line comes back short (10 mic belts out, 9 back). The packer receives the 9, and the 1
is either reported missing now (and leaves stock) or stays Out for later. Today the job page's
Out stage returns every unit still out with ONE condition.

**Goals.** Split one line's return by count across Good / Damaged / Missing, leaving the uncounted
remainder Out. A Missing count of counted (bulk) gear comes off stock until found. Non-goals: a
multi-line split (several ticked lines keep today's all-back, one-condition return); the returns
station (floor Returning mode).

**Approaches.**
1. *Counts in the existing return check (picked).* When exactly one line with > 1 still out is
   received, the return check shows Good / Damaged / Missing steppers (Good defaults to all;
   "Still out" = the rest). Fires the existing `checkInItems` once with one item per non-zero
   condition (`quantity` already honoured server-side). Row ⋯ on Out gets `Receive…`.
2. *A separate "Receive some…" count dialog, then the condition dialog.* Two steps for the common
   short case; rejected.
3. *Per-unit chips for bulk.* Bulk is one unit row with a quantity; no chips to tick. Rejected.

**Stock (owner: "take it off stock").** Serialised units already go `LOST` on a Missing return.
Bulk did not: the bulk branch released the full returned quantity to the shelf regardless of
condition. Now a MISSING bulk return (standalone, non-kit-child line):
- `bulkAssets.totalQuantity -= n` (availability reads total) and `bulkAssets.missingQuantity += n`;
  `availableQuantity` is NOT incremented for those n (they never came back).
- the bulk unit row records `missingQuantity += n` (part of `returnedQuantity`), so every reverse
  restores exactly that: Move to Out (unreturn) and Move to Prepped (undeploy of a partly returned
  unit) put `n` back on total and take it off `missingQuantity`.
- One helper owns the arithmetic: `convex/lib/bulkMissing.ts`.
- Bulk asset page: `n missing` fact and `Mark found…` (total += n, available += n, missing -= n)
  with the exact `fieldEditUndo` Undo.

**Left to the builder.** Copy, layout of the steppers (DESIGN.md), test fixtures.
