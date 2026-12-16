/// <reference lib="webworker" />

/**
 * Web Push and legacy-cache handlers (#1244, design §13), imported by the
 * service worker source `worker/sw.ts` (built by Serwist, FEATUREDOCS/19
 * "Service worker"). Before that this file was next-pwa's `customWorkerSrc`,
 * which a Turbopack build never compiled, so production had no worker at all.
 *
 * Sender: `src/lib/web-push.ts`, called by the urgent follow-up push
 * (`src/server/follow-up-push.ts`, FEATUREDOCS/82), with a `{ title, body,
 * href, tag }` payload. `src/hooks/use-push-subscription.ts` is the other
 * half (subscribe/unsubscribe, storing the row in `pushSubscriptions`).
 */

declare const self: ServiceWorkerGlobalScope;

interface PushPayload {
  title?: string;
  body?: string;
  href?: string;
  tag?: string;
}

function parsePushPayload(event: PushEvent): PushPayload {
  try {
    return event.data ? (event.data.json() as PushPayload) : {};
  } catch {
    return { body: event.data?.text() };
  }
}

self.addEventListener("push", (event: PushEvent) => {
  const payload = parsePushPayload(event);
  const title = payload.title ?? "RVLT Flow";
  event.waitUntil(
    self.registration.showNotification(title, {
      body: payload.body,
      tag: payload.tag,
      data: { href: payload.href ?? "/dashboard" },
      icon: "/icons/icon-192.png",
    }),
  );
});

self.addEventListener("notificationclick", (event: NotificationEvent) => {
  event.notification.close();
  const href = (event.notification.data as { href?: string } | undefined)?.href ?? "/dashboard";
  event.waitUntil(
    (async () => {
      const clientsList = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      const existing = clientsList.find((c) => "focus" in c);
      if (existing) {
        await (existing as WindowClient).focus();
        return;
      }
      await self.clients.openWindow(href);
    })(),
  );
});

// Older next-pwa workers cached pages/RSC/API responses. The replacement worker
// must remove those legacy app-owned caches as well as stop writing new ones.
// Never inspect or copy their responses into the public offline shell.
self.addEventListener("activate", (event: ExtendableEvent) => {
  const legacy = new Set([
    "pages", "pages-rsc", "pages-rsc-prefetch", "apis", "next-data",
    "start-url", "cross-origin", "static-data-assets", "next-image",
    "google-fonts-webfonts", "google-fonts-stylesheets", "static-font-assets",
    "static-image-assets", "next-static-js-assets", "static-audio-assets",
    "static-video-assets", "static-js-assets", "static-style-assets",
  ]);
  event.waitUntil(caches.keys().then(names => Promise.all(
    names.filter(name => legacy.has(name)).map(name => caches.delete(name)),
  )));
});

// Module scope keeps the service-worker `self` declaration separate from lib.webworker.
export {};
