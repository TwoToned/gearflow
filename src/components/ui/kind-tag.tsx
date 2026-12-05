import type { RowKindTag } from "@/lib/primitives/types";
import { cn } from "@/lib/utils";

/**
 * A line's kind after its title (`Kit`, `Group · 3`, `Sub-hire`, `Custom`): a quiet muted word, 11.5px medium, no
 * fill or border. The prototypes declare tinted `.tag-kit` / `.tag-grp` / `.tag-sub`, but their quiet layer
 * (`.tag{background:transparent!important;…;color:var(--muted)!important}`) renders every tag this way, and DESIGN.md
 * keeps tags muted. Kinds stay apart by their WORDS and by structure (a group's members indent under it; a kit's
 * members print "in kit"), never by hue. `tone` is kept on the data (`data-kind-tag`) for tests and future use.
 * The ONE renderer for `RowKindTag`.
 */
export function KindTag({ tag, className }: { tag: RowKindTag; className?: string }) {
  return (
    <span
      data-kind-tag={tag.tone}
      className={cn("inline-flex shrink-0 items-center whitespace-nowrap text-[11.5px] font-medium leading-none text-muted", className)}
    >
      {tag.label}
    </span>
  );
}
