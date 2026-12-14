"use client";

import { useState } from "react";

/**
 * The value, or while it is `undefined` / empty the last one this hook saw for the same `key`. A Convex read drops to
 * `undefined` when the connection (and with it the auth token) is lost, so with no signal a page would forget the job
 * it already showed: the warehouse page lost the job version its saved scans must carry, and the smart scanner's
 * progress went back to "Loading". A new `key` (another job, another mode) forgets the old value.
 */
export function useLastKnown<T>(value: T | undefined, key: string): T | undefined {
  const [known, setKnown] = useState<{ key: string; value: T } | null>(null);
  const present = value !== undefined && value !== null && value !== "";
  if (present && (known?.key !== key || known.value !== value)) setKnown({ key, value });
  if (present) return value;
  return known?.key === key ? known.value : undefined;
}
