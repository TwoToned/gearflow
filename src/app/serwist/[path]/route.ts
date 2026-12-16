import { createSerwistRoute } from "@serwist/turbopack";

/**
 * Builds and serves the service worker at `/serwist/sw.js` (FEATUREDOCS/19,
 * "Service worker"). Static: generated once at build time. Replaces
 * `@ducanh2912/next-pwa`, a webpack plugin that a Turbopack build skips, which
 * left production with no service worker.
 */
// One /offline revision per deploy: the release (Dockerfile) or the build start.
const revision = process.env.NEXT_PUBLIC_APP_RELEASE || String(Date.now());

export const { dynamic, dynamicParams, revalidate, generateStaticParams, GET } = createSerwistRoute({
  swSrc: "worker/sw.ts",
  useNativeEsbuild: true,
  esbuildOptions: { sourcemap: false },
  additionalPrecacheEntries: [{ url: "/offline", revision }],
  // The build's own code plus the public files the middleware serves without a
  // session (src/middleware.ts). Icons and the scanner WASM need a session, and
  // an install that runs on the login page must not fail on a redirect.
  globPatterns: [
    ".next/static/**/*.{js,css}",
    // Latin font subsets only: the others (Cyrillic, Vietnamese, Devanagari)
    // load on demand if a page ever needs them.
    ".next/static/media/*latin*.woff2",
    "public/stickers/gaff-tape-sticker.svg",
    "public/manifest.json",
  ],
  globIgnores: ["**/*.map", "public/sensitive/**"],
});
