"use client";
// use-client: unwraps the route params promise for the client record page (R-8.1.1)

import { Suspense, use } from "react";

import { RequirePermission } from "@/components/auth/require-permission";
import { KitDetailPage } from "@/components/kits/record/kit-detail";
import { DetailPageSkeleton } from "@/components/ui/skeleton";

export default function KitRoute({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  return (
    <Suspense fallback={<DetailPageSkeleton />}>
      <RequirePermission resource="kit" action="read">
        <KitDetailPage id={id} />
      </RequirePermission>
    </Suspense>
  );
}
