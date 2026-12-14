/**
 * The one set of responsive breakpoints (UX unification D67/D68).
 *
 * Phone is `max-width: 799px`; Tailwind's `md` is therefore 800px
 * (`--breakpoint-md` in globals.css `@theme`, kept in step by
 * `breakpoints.test.ts`). The tablet icon rail applies at <= 1023px
 * (Tailwind `lg` = 1024px). An iPad in portrait (820px Air / 10th gen,
 * 834px Pro 11) is therefore a TABLET: the rail and two columns (owner
 * decision 2026-12-13, supersedes D68's 859). An iPad mini (744px) keeps
 * the phone layout.
 */
export const PHONE_MAX = 799;
export const TABLET_MAX = 1023;

export const PHONE_MEDIA_QUERY = `(max-width: ${PHONE_MAX}px)`;
/** The complement of PHONE_MEDIA_QUERY (Tailwind `md` and up). */
export const DESKTOP_MEDIA_QUERY = `(min-width: ${PHONE_MAX + 1}px)`;

/**
 * Where the sidebar is the 72px icon rail (D67, widened for iPad landscape): every screen up to TABLET_MAX, and a
 * TOUCH screen up to TOUCH_RAIL_MAX. An iPad Air / Pro 11 in landscape is 1180–1194px wide: with the 220px sidebar
 * the job tables had ~960px and wrapped their cells; with the rail they get ~1100px. A laptop at the same width keeps
 * the full, collapsible sidebar (a fine pointer). `globals.css` mirrors this in `@custom-variant rail`.
 */
export const TOUCH_RAIL_MAX = 1279;
export const RAIL_MEDIA_QUERY = `(max-width: ${TABLET_MAX}px), (max-width: ${TOUCH_RAIL_MAX}px) and (pointer: coarse)`;
