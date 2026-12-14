/**
 * Redact secrets from a URL before it leaves the browser in an analytics event
 * or a session replay (`$current_url`, `$referrer`, replay navigation, network
 * timing names).
 *
 * The app's URLs ARE its state (`?tab=`, `?stage=`, list filters, `?edit=1`), and
 * a bug report needs that state, so query strings are kept. Only parameters that
 * can carry a credential are blanked: password-reset and invite tokens, OAuth
 * `code` / `state`, the crew iCal `token`, signatures. The path is kept (it holds
 * opaque cuids only). Pure and total: a value that is not a parseable URL is
 * returned unchanged.
 */
const SENSITIVE_PARAM = /token|secret|password|passwd|^pass$|key|code|^state$|sig|signature|otp|auth|session|jwt|credential/i;

export const REDACTED = "[redacted]";

export function redactSensitiveUrl(value: string): string {
  if (!value.includes("?") && !value.includes("#")) return value;
  let url: URL;
  try {
    url = new URL(value, "https://placeholder.invalid");
  } catch {
    return value;
  }
  let changed = false;
  for (const name of [...new Set(url.searchParams.keys())]) {
    if (SENSITIVE_PARAM.test(name)) {
      url.searchParams.set(name, REDACTED);
      changed = true;
    }
  }
  // A fragment can carry an OAuth implicit-flow token (#access_token=…).
  if (url.hash && SENSITIVE_PARAM.test(url.hash)) {
    url.hash = REDACTED;
    changed = true;
  }
  if (!changed) return value;
  const absolute = /^[a-z][a-z0-9+.-]*:/i.test(value);
  return absolute ? url.toString() : `${url.pathname}${url.search}${url.hash}`;
}

/** URL-bearing properties posthog-js sets on every event. */
export const URL_PROPERTIES = ["$current_url", "$referrer", "$initial_current_url", "$initial_referrer"] as const;
