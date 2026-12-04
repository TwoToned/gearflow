"use client";
// use-client: unwraps the route params promise for the client record page (R-8.1.1)

import { use } from "react";

import { RequirePermission } from "@/components/auth/require-permission";
import { LocationDetailPage } from "@/components/locations/record/location-detail";

export default function LocationRoute({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  return (
    <RequirePermission resource="location" action="read">
      <LocationDetailPage id={id} />
    </RequirePermission>
  );
}
