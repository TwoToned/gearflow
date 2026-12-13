/**
 * The one set of responsive breakpoints (UX unification D67/D68).
 *
 * Phone is `max-width: 859px`; Tailwind's `md` is therefore 860px
 * (`--breakpoint-md` in globals.css `@theme`, kept in step by
 * `breakpoints.test.ts`). The tablet icon rail applies at <= 1023px
 * (Tailwind `lg` = 1024px).
 */
export const PHONE_MAX = 859;
export const TABLET_MAX = 1023;

export const PHONE_MEDIA_QUERY = `(max-width: ${PHONE_MAX}px)`;
export const TABLET_MEDIA_QUERY = `(max-width: ${TABLET_MAX}px)`;

/**
 * Where the sidebar is the 72px icon rail (D67, widened for iPad landscape): every screen up to TABLET_MAX, and a
 * TOUCH screen up to TOUCH_RAIL_MAX. An iPad Air / Pro 11 in landscape is 1180–1194px wide: with the 220px sidebar
 * the job tables had ~960px and wrapped their cells; with the rail they get ~1100px. A laptop at the same width keeps
 * the full, collapsible sidebar (a fine pointer). `globals.css` mirrors this in `@custom-variant rail`.
 */
export const TOUCH_RAIL_MAX = 1279;
export const RAIL_MEDIA_QUERY = `(max-width: ${TABLET_MAX}px), (max-width: ${TOUCH_RAIL_MAX}px) and (pointer: coarse)`;
