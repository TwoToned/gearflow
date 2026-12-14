/**
 * One label sits in front of the lens for many frames. A value is taken once, and taken again only after it has
 * been OUT of view for `windowMs`: the window counts from when the value was last SEEN, not from when it was taken,
 * so a tag held still fires once (it used to re-fire every window, queueing duplicate offline scans) while lifting
 * it away and back still scans it again (counting a bulk bin by re-scanning its tag).
 */
export interface LastHit { value: string; seenAt: number }

export function takeDecodedValue(last: LastHit | null, value: string, now: number, windowMs: number): { take: boolean; last: LastHit } {
  const repeat = last !== null && last.value === value && now - last.seenAt < windowMs;
  return { take: !repeat, last: { value, seenAt: now } };
}
