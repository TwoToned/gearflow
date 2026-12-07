"use client";
// use-client: interactive client route (below-the-fold interactivity) (R-8.1.1)

import { NewJobWizard } from "@/components/projects/new-job/new-job-wizard";
import { CanDo } from "@/components/auth/permission-gate";
import { RequirePermission } from "@/components/auth/require-permission";
import { FadeIn } from "@/components/ui/motion";

export default function NewProjectPage() {
  return (
    <RequirePermission resource="project" action="create">
    <CanDo resource="project" action="create" fallback={<div className="mx-auto max-w-3xl py-8 text-center text-muted">You do not have permission to create jobs.</div>}>
      <FadeIn>
        {/* The trail is the top bar's (`Jobs › New`): no second copy here. */}
        <div className="mx-auto max-w-3xl space-y-4">
          <NewJobWizard />
        </div>
      </FadeIn>
    </CanDo>
    </RequirePermission>
  );
}
