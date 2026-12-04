/**
 * The drag grip's look (prototype `.grip`), shared by every `dragHandle`: faint, 14 px wide with a 24 px hit area,
 * shown on row hover or focus wherever the pointer can hover (always shown where it cannot).
 */
export const ROW_GRIP_CLASS =
  "relative grid h-6 w-3.5 shrink-0 cursor-grab touch-none place-items-center text-faint hover:text-ink after:absolute after:inset-y-0 after:-inset-x-[5px] after:content-[''] focus-visible:opacity-100 [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover/row:opacity-100";
/** The blank a non-draggable row (or a nested head) keeps in the grip's place. */
export const ROW_GRIP_SPACER_CLASS = "inline-block h-6 w-3.5 shrink-0";
