/** `1 job`, `3 jobs`: the one count-and-noun helper (a plain module, safe in server actions and Convex-free libs). */
export const plural = (n: number, noun: string): string => `${n} ${noun}${n === 1 ? "" : "s"}`;
