"use client";
// use-client: reads route params and mounts the live record page (R-8.1.1)

import { Suspense, use } from "react";

import { ModelDetailPage } from "@/components/assets/model-record/model-detail";
import { RequirePermission } from "@/components/auth/require-permission";
import { DetailPageSkeleton } from "@/components/ui/skeleton";

export default function ModelDetailRoute({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  return (
    <RequirePermission resource="model" action="read">
      <Suspense fallback={<DetailPageSkeleton />}>
        <ModelDetailPage id={id} />
      </Suspense>
    </RequirePermission>
  );
}
