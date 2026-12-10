import { z } from "zod";

import { JOB_TYPE_KEY_MAX } from "../../../convex/lib/jobTypes";
import { PAPERWORK_CATEGORIES } from "../../../convex/lib/jobPaperwork";

/**
 * One job type's required file categories (Settings → Job paperwork, owner decision 2026-12-02). The category
 * allow-list is the server's own (`convex/lib/jobPaperwork.ts`), so the form and the write cannot disagree;
 * `setNative` mirrors these bounds (R-8.6.2).
 */
export const jobPaperworkSchema = z.object({
  // A key from the org's job type list (the server checks it is in that list).
  projectType: z.string().min(1).max(JOB_TYPE_KEY_MAX),
  categories: z.array(z.enum(PAPERWORK_CATEGORIES)).max(PAPERWORK_CATEGORIES.length),
});

export type JobPaperworkInput = z.input<typeof jobPaperworkSchema>;
