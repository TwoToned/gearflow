import type { Metadata, Viewport } from "next";
import { ThemeProvider } from "@/components/providers/theme-provider";
import { ConvexClientProvider } from "@/components/providers/convex-provider";
import { GoogleMapsProvider } from "@/components/providers/google-maps-provider";
import { GlobalErrorBoundary } from "@/components/error-boundary";
import { PostHogProvider } from "@/components/providers/posthog-provider";
import { SerwistProvider } from "@serwist/turbopack/react";
import { DomPatch } from "@/components/dom-patch";
import { OverlayLockReset } from "@/components/overlay-lock-reset";
import { ChunkReload } from "@/components/chunk-reload";
import { ReducedMotionProvider } from "@/components/ui/motion";
import { Toaster } from "@/components/ui/sonner";
import { getPlatformName } from "@/lib/platform";
import "./fonts";
import "./globals.css";

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: [
    // The status bar band matches the app's own paper (globals.css --paper per scheme).
    { media: "(prefers-color-scheme: dark)", color: "#141210" },
    { media: "(prefers-color-scheme: light)", color: "#F4EEE1" },
  ],
};

export async function generateMetadata(): Promise<Metadata> {
  const platformName = await getPlatformName();
  return {
    title: `${platformName} — Asset & Rental Management`,
    description:
      "Professional asset and rental management for AV and theatre production companies.",
    manifest: "/manifest.json",
    appleWebApp: {
      capable: true,
      // `default`, not `black-translucent`: a translucent status bar draws the page UNDER it, and iOS lays its
      // own top-edge blur over whatever sits there, which turned the top bar's title and icons hazy in the
      // installed app. The top bar now starts below the status bar (env(safe-area-inset-top) is then 0).
      statusBarStyle: "default",
      title: platformName,
    },
    other: {
      "mobile-web-app-capable": "yes",
    },
  };
}

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <link rel="apple-touch-icon" href="/icons/apple-touch-icon.png" />
        <DomPatch />
      </head>
      <body
        className="antialiased"
        suppressHydrationWarning
      >
        <GlobalErrorBoundary>
          <OverlayLockReset />
          <ChunkReload />
          {/* Registers /serwist/sw.js (FEATUREDOCS/19, "Service worker"). Never
              caches pages: cacheOnNavigation off. No reload on reconnect: it
              would throw away a half-filled form. */}
          <SerwistProvider
            swUrl="/serwist/sw.js"
            disable={process.env.NODE_ENV === "development"}
            cacheOnNavigation={false}
            reloadOnOnline={false}
          >
          <PostHogProvider>
            <ThemeProvider>
              <GoogleMapsProvider>
                <ConvexClientProvider>
                  <ReducedMotionProvider>{children}</ReducedMotionProvider>
                </ConvexClientProvider>
              </GoogleMapsProvider>
            </ThemeProvider>
          </PostHogProvider>
          </SerwistProvider>
          <Toaster />
        </GlobalErrorBoundary>
      </body>
    </html>
  );
}
