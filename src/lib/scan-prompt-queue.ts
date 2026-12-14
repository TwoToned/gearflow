/**
 * The scanner's prompt queue (docs/designs/scanner-run-mode.md §2, §6a): every question a scan raises waits here, oldest
 * first, so a fast second scan can never overwrite a question that is still open. Pure: the page owns the array, these
 * functions only say what the next array is and whether the camera should stop reading.
 *
 * A prompt is BLOCKING when its answer changes what the next scan would do (the check-timing question, adding an item
 * to the job, unsealing a case, taking gear out of another case on a re-pack); the rest queue while scanning continues. Reading also
 * pauses once `PROMPT_CAP` questions are waiting, so the tray never grows faster than anyone can read it.
 */

/** Questions waiting before the camera stops reading until one is answered. */
export const PROMPT_CAP = 3;

type PromptKind = "accessory" | "checkMode" | "borrow" | "add" | "unseal" | "repack";

const BLOCKING: Record<PromptKind, boolean> = {
  accessory: false,
  borrow: false,
  checkMode: true,
  add: true,
  unseal: true,
  repack: true,
};

export interface QueuedPrompt {
  /** Unique per prompt. */
  id: string;
  kind: PromptKind;
  /** The tag (or line + unit) the prompt is about: a re-scan of it brings its card to the front instead of asking twice. */
  key: string;
}

const isBlocking = (p: QueuedPrompt) => BLOCKING[p.kind];

/** Appends a prompt; a prompt about the same thing that is already waiting is brought to the front instead. */
export function enqueue<P extends QueuedPrompt>(queue: readonly P[], prompt: P): P[] {
  const same = queue.find((q) => q.key === prompt.key && q.kind === prompt.kind);
  return same ? bringToFront(queue, same.key) : [...queue, prompt];
}

/** Removes one prompt (answered or discarded). */
export const removePrompt = <P extends QueuedPrompt>(queue: readonly P[], id: string): P[] => queue.filter((q) => q.id !== id);

/** `Later`: the head goes to the back, the next question shows. */
export function later<P extends QueuedPrompt>(queue: readonly P[]): P[] {
  if (queue.length < 2) return [...queue];
  const [head, ...rest] = queue;
  return [...rest, head];
}

/** A re-scan of something with a waiting question shows that question first. */
export function bringToFront<P extends QueuedPrompt>(queue: readonly P[], key: string): P[] {
  const i = queue.findIndex((q) => q.key === key);
  if (i <= 0) return [...queue];
  return [queue[i], ...queue.slice(0, i), ...queue.slice(i + 1)];
}

export type PauseReason = "answer" | "cap";

/**
 * Why the camera stops reading, or null while it reads. The head is what is on screen, so only a BLOCKING head
 * pauses; a blocking question parked behind it with `Later` does not.
 */
export function pauseReason(queue: readonly QueuedPrompt[]): PauseReason | null {
  if (queue.length === 0) return null;
  if (isBlocking(queue[0])) return "answer";
  return queue.length >= PROMPT_CAP ? "cap" : null;
}

const PAUSE_WORDS: Record<PauseReason, string> = {
  answer: "Paused · answer below to keep scanning",
  cap: `${PROMPT_CAP} waiting · answer one to keep scanning`,
};

/**
 * The panel's pause line: a question first, then a single check on the form (`Now`: you are holding that item). A run
 * through several held checks keeps reading, so scanning the item in your hand jumps to its form (§4).
 */
export function pauseWords(reason: PauseReason | null, checking: "single" | "run" | null): string | null {
  if (reason) return PAUSE_WORDS[reason];
  return checking === "single" ? "Paused · finish the check below to keep scanning" : null;
}
