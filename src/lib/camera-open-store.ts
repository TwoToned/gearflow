/**
 * Whether a camera scanner is open (any of them: the dock camera, the shell's Scan). The Toaster reads it so a toast
 * never lands on the scanner panel's buttons on a phone: while a camera is open, toasts sit at the top, over the
 * viewport. A count, not a flag, so two cameras opening and closing out of order can't leave it wrong.
 */
let open = 0;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

/** Marks one camera open; returns its close. Idempotent per call. */
export function markCameraOpen(): () => void {
  open += 1;
  emit();
  let closed = false;
  return () => {
    if (closed) return;
    closed = true;
    open = Math.max(0, open - 1);
    emit();
  };
}

export function subscribeCameraOpen(cb: () => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

export const isCameraOpen = () => open > 0;
