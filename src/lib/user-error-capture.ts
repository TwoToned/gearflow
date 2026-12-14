import { toast } from "sonner";
import { capture, AnalyticsEvent } from "@/lib/analytics";

/**
 * Capture every error toast as a `user_error_shown` event, so a bug report that
 * says "it told me X" can be found in PostHog next to the replay.
 *
 * `toast` is ONE shared object across the bundle (sonner attaches `error` to
 * it), so wrapping its `error` once covers all ~400 call sites without touching
 * them. Installed once, after PostHog initialises (posthog-provider.tsx);
 * idempotent. The wrapped call always runs the original first and its return
 * value is passed through, so the UI behaves exactly as before.
 *
 * Properties: the message (and description) as rendered, cut to 300 chars, the
 * path, and a `code` when the caller passed a ConvexError-shaped `{ code }`
 * through `id` (several surfaces key their toasts by error code).
 */
const INSTALLED = Symbol.for("gearflow.userErrorCapture");
const MAX = 300;

type ToastWithError = typeof toast & { [INSTALLED]?: true };

function text(value: unknown): string | undefined {
  if (typeof value === "string") return value.slice(0, MAX);
  if (typeof value === "number") return String(value);
  return undefined; // a React node: the message is not plain text
}

export function installUserErrorCapture(target: ToastWithError = toast as ToastWithError): void {
  if (target[INSTALLED]) return;
  const original = target.error;
  const wrapped = ((message: Parameters<typeof original>[0], data?: Parameters<typeof original>[1]) => {
    const result = original(message, data);
    try {
      const description = typeof data?.description === "function" ? undefined : text(data?.description);
      capture(AnalyticsEvent.UserErrorShown, {
        message: text(message) ?? "(rich content)",
        ...(description ? { description } : {}),
        ...(typeof data?.id === "string" ? { toast_id: data.id.slice(0, 100) } : {}),
        path: typeof window === "undefined" ? undefined : window.location.pathname,
      });
    } catch {
      // Telemetry must never break the toast.
    }
    return result;
  }) as typeof original;
  target.error = wrapped;
  target[INSTALLED] = true;
}
