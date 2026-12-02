"use client";

import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ActionMenu } from "@/components/ui/action-menu";
import { useCanDo } from "@/lib/use-permissions";
import { buildHomeJobRowActions } from "@/lib/row-actions/home-job-row";

/** The ⋯ on a floor / upcoming row (§6c.2); the builder owns what is on it. */
export function HomeJobRowMenu({ jobId, name, kind }: { jobId: string; name: string; kind: "floor" | "upcoming" }) {
  const router = useRouter();
  const canFloor = useCanDo("warehouse", "read");
  const jobHref = `/projects/${jobId}`;
  const spec = buildHomeJobRowActions({
    kind,
    onOpenFloor: canFloor ? () => router.push(`/warehouse/${jobId}`) : undefined,
    onOpenJob: () => router.push(jobHref),
    onOpenBooked: () => router.push("/projects?seg=booked"),
    copyLink: () => void navigator.clipboard.writeText(`${window.location.origin}${jobHref}`).then(() => toast.success("Link copied")),
  });
  return <ActionMenu label={`${name} actions`} spec={spec} />;
}
