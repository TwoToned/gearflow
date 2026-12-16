import { ListPageSkeleton } from "@/components/ui/skeleton";

/**
 * Shown the instant a link in the app is tapped, while the next page's code and
 * payload arrive (FEATUREDOCS/06, "Instant navigation"). Before this there was no
 * loading boundary anywhere in (app): a tap left the old page frozen until the
 * server answered, and Next.js could not prefetch any dynamic route.
 */
export default function AppLoading() {
  return <ListPageSkeleton />;
}
