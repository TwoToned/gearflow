import { devices, expect, test, type CDPSession, type Page } from "@playwright/test";
import { resetHarnessDb } from "./harness-db-reset";
import {
  addModelLineItem,
  createAssetForModel,
  createModel,
  createOrgSkipAll,
  createProject,
  harnessUser,
  registerNewUser,
} from "./harness-helpers";

/**
 * Phone gestures (FEATUREDOCS/19 "Swipe from the body, too" / "Other phone gestures", PR #1538), played as REAL
 * touch input: Chromium's `Input.dispatchTouchEvent` goes through the browser's own touch pipeline, so passive vs
 * non-passive listeners, native scrolling and `preventDefault` behave as on a device (a synthetic `dispatchEvent`
 * would prove nothing about scrolling). iPhone 12 viewport, touch + mobile emulation, on Chromium (CDP needs it).
 *
 * Videos: every test records (`test-results/**`/video.webm) locally; CI keeps them only on failure.
 */
const iphone = devices["iPhone 12"];
test.use({
  ...iphone,
  browserName: "chromium",
  defaultBrowserType: "chromium",
  video: process.env.CI ? "retain-on-failure" : { mode: "on", size: iphone.viewport },
  // Desktop Chromium turns a horizontal touch swipe ANYWHERE into history back/forward (touchscreen laptops). Phones
  // have no such gesture, and it would mask what the app's own edge swipe does.
  launchOptions: { args: ["--disable-features=OverscrollHistoryNavigation"] },
});

type Pt = { x: number; y: number };

/** One finger from `from` to `to` in `steps` moves at ~60 Hz, then lifted. */
async function swipe(cdp: CDPSession, from: Pt, to: Pt, { steps = 14, frameMs = 16 } = {}) {
  const point = (p: Pt) => [{ x: p.x, y: p.y, id: 1, radiusX: 4, radiusY: 4, force: 1 }];
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: point(from) });
  for (let i = 1; i <= steps; i++) {
    const p = { x: from.x + ((to.x - from.x) * i) / steps, y: from.y + ((to.y - from.y) * i) / steps };
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: point(p) });
    await new Promise((r) => setTimeout(r, frameMs));
  }
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
}

async function tap(cdp: CDPSession, p: Pt) {
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: p.x, y: p.y, id: 1 }] });
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
}

async function centerOf(page: Page, selector: Parameters<Page["locator"]>[0] | ReturnType<Page["locator"]>): Promise<Pt> {
  const loc = typeof selector === "string" ? page.locator(selector) : selector;
  const box = (await loc.boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/** The open More sheet (a Radix dialog titled "More"). */
const moreSheet = (page: Page) => page.getByRole("dialog", { name: "More" });

async function openMore(page: Page) {
  await page.getByRole("navigation", { name: "Primary" }).getByRole("button", { name: "More" }).click();
  await expect(moreSheet(page)).toBeVisible();
  await page.waitForTimeout(600); // let the slide-in finish before the finger lands
}

test.describe("harness: phone gestures", () => {
  test.skip(!process.env.E2E_HARNESS, "requires the seeded Convex harness (E2E_HARNESS=1)");
  test.describe.configure({ mode: "serial" });

  let projectId = "";
  const user = harnessUser("gestures");

  test.beforeAll(async ({ browser }) => {
    test.setTimeout(240_000);
    await resetHarnessDb();
    // Seeded on a desktop viewport, where the shared helpers run; the gestures then play on the phone.
    const ctx = await browser.newContext({ ...devices["Desktop Chrome"], storageState: undefined });
    const page = await ctx.newPage();
    const model = `Gesture Model ${Date.now()}`;
    await registerNewUser(page, user);
    await createOrgSkipAll(page, `Gestures Org ${Date.now()}`);
    await createModel(page, model);
    await createAssetForModel(page, model);
    projectId = await createProject(page, "Gesture Job", `GEST-${Date.now() % 100000}`);
    // The Packing tab offers `Add case` (a right-side sheet) once the job has gear.
    await addModelLineItem(page, projectId, model);
    await ctx.storageState({ path: "test-results/gestures-auth.json" });
    await ctx.close();
  });
  test.use({ storageState: "test-results/gestures-auth.json" });

  // Hold the last frame so each local video ends on the outcome (the recorder trails the page by a few frames).
  test.afterEach(async ({ page }) => {
    if (!process.env.CI) await page.waitForTimeout(1200);
  });

  // Touches are invisible in a recording: draw a finger dot that follows them (inert, for the videos only).
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      const show = (e: TouchEvent) => {
        let dot = document.getElementById("__finger");
        if (!dot) {
          dot = document.createElement("div");
          dot.id = "__finger";
          dot.style.cssText =
            "position:fixed;z-index:2147483647;width:34px;height:34px;margin:-17px 0 0 -17px;border-radius:50%;" +
            "background:rgba(255,255,255,.55);border:2px solid rgba(0,0,0,.45);pointer-events:none;left:0;top:0";
          document.documentElement.appendChild(dot);
        }
        const t = e.touches[0];
        if (!t) return void (dot.style.display = "none");
        dot.style.display = "block";
        dot.style.transform = `translate(${t.clientX}px, ${t.clientY}px)`;
      };
      for (const type of ["touchstart", "touchmove", "touchend", "touchcancel"]) {
        window.addEventListener(type, show as EventListener, { capture: true, passive: true });
      }
    });
  });

  test("More menu: a swipe down that starts on a row in the middle closes it, and does not open the row", async ({ page }) => {
    const cdp = await page.context().newCDPSession(page);
    await page.goto("/dashboard");
    await openMore(page);
    const rows = moreSheet(page).getByRole("button");
    const middle = rows.nth(Math.floor((await rows.count()) / 2));
    const start = await centerOf(page, middle);
    await swipe(cdp, start, { x: start.x, y: start.y + 320 });
    await expect(moreSheet(page)).toBeHidden();
    await page.waitForTimeout(800);
    await expect(page).toHaveURL(/\/dashboard\b/); // the row under the finger was not tapped
  });

  test("More menu: a short, slow drag springs back and the sheet stays open", async ({ page }) => {
    const cdp = await page.context().newCDPSession(page);
    await page.goto("/dashboard");
    await openMore(page);
    const start = await centerOf(page, moreSheet(page).getByRole("button").nth(2));
    await swipe(cdp, start, { x: start.x, y: start.y + 40 }, { steps: 20, frameMs: 40 });
    await page.waitForTimeout(400);
    await expect(moreSheet(page)).toBeVisible();
    await expect.poll(() => moreSheet(page).evaluate((el) => getComputedStyle(el).transform)).toMatch(/none|matrix\(1, 0, 0, 1, 0, 0\)/);
  });

  test("scrolled content scrolls instead of closing the sheet", async ({ page }) => {
    // A short phone, so the More sheet's rows overflow and its body scrolls.
    await page.setViewportSize({ width: 390, height: 460 });
    const cdp = await page.context().newCDPSession(page);
    await page.goto("/dashboard");
    await openMore(page);
    const sheet = moreSheet(page);
    const overflow = await sheet.evaluate((el) => el.scrollHeight - el.clientHeight);
    test.skip(overflow < 60, `More sheet does not overflow at this height (${overflow}px)`);
    await sheet.evaluate((el) => (el.scrollTop = el.scrollHeight));
    const before = await sheet.evaluate((el) => el.scrollTop);
    const start = await centerOf(page, sheet);
    await swipe(cdp, start, { x: start.x, y: start.y + 200 });
    await page.waitForTimeout(500);
    await expect(sheet).toBeVisible();
    expect(await sheet.evaluate((el) => el.scrollTop)).toBeLessThan(before);
  });

  test("a swipe that starts in a text field does not close a form sheet; one from its body does", async ({ page }) => {
    const cdp = await page.context().newCDPSession(page);
    await page.goto("/clients?new=1");
    const form = page.locator("[data-slot=form-sheet]");
    await expect(form).toBeVisible();
    await page.waitForTimeout(600);
    const field = form.locator("input[type=text], input:not([type])").first();
    const inField = await centerOf(page, field);
    await swipe(cdp, inField, { x: inField.x, y: inField.y + 320 });
    await page.waitForTimeout(500);
    await expect(form).toBeVisible();

    // The form is still untouched (not dirty), so a swipe from the title closes it.
    const head = await centerOf(page, form.getByRole("heading").first());
    await swipe(cdp, head, { x: head.x, y: head.y + 360 });
    await expect(form).toBeHidden();
  });

  test("a side sheet (right) closes on a swipe toward its edge", async ({ page }) => {
    const cdp = await page.context().newCDPSession(page);
    await page.goto(`/projects/${projectId}?tab=packing`);
    await page.getByRole("button", { name: /Add case/ }).first().click();
    const sheet = page.getByRole("dialog", { name: "New container" });
    await expect(sheet).toBeVisible();
    await page.waitForTimeout(700);
    // Start on the title, not mid-form: a swipe that starts in a field is deliberately the field's (text selection).
    const start = await centerOf(page, sheet.getByRole("heading", { name: "New container" }));
    await swipe(cdp, start, { x: start.x + 240, y: start.y + 6 });
    await expect(sheet).toBeHidden();
  });

  test("re-tapping the current tab scrolls the page back to the top", async ({ page }) => {
    const cdp = await page.context().newCDPSession(page);
    await page.goto("/projects");
    const main = page.locator("[data-slot=app-main]");
    // A fresh org's list is short: give the page height to scroll (test scaffolding, not app content; a stylesheet
    // rule, because React re-renders drop an appended node).
    await page.addStyleTag({ content: "[data-slot=app-main] > * { min-height: 3000px; }" });
    await page.waitForTimeout(1000);
    // Scroll down with the finger, as a person would.
    await swipe(cdp, { x: 200, y: 520 }, { x: 200, y: 120 }, { steps: 10, frameMs: 16 });
    await swipe(cdp, { x: 200, y: 520 }, { x: 200, y: 120 }, { steps: 10, frameMs: 16 });
    await expect.poll(() => main.evaluate((el) => el.scrollTop)).toBeGreaterThan(300);
    await page.waitForTimeout(1200); // the fling settles (a tap mid-fling only stops it, as on a phone)
    await tap(cdp, await centerOf(page, page.getByRole("navigation", { name: "Primary" }).getByRole("link", { name: "Jobs" })));
    await expect.poll(() => main.evaluate((el) => el.scrollTop), { timeout: 3000 }).toBe(0);
    await expect(page).toHaveURL(/\/projects$/);
  });

  test("controls are touch-action: manipulation, and a fast double tap does not zoom", async ({ page }) => {
    const cdp = await page.context().newCDPSession(page);
    await page.goto("/dashboard");
    const tabLink = page.getByRole("navigation", { name: "Primary" }).getByRole("link").first();
    expect(await tabLink.evaluate((el) => getComputedStyle(el).touchAction)).toBe("manipulation");
    const p = await centerOf(page, page.locator("[data-slot=app-main] p, [data-slot=app-main] h1").first());
    await tap(cdp, p);
    await page.waitForTimeout(80);
    await tap(cdp, p);
    await page.waitForTimeout(600);
    expect(await page.evaluate(() => window.visualViewport?.scale ?? 1)).toBe(1);
  });

  test("edge swipe back (installed iOS app, simulated with navigator.standalone)", async ({ page }) => {
    await page.addInitScript(() => Object.defineProperty(navigator, "standalone", { value: true, configurable: true }));
    const cdp = await page.context().newCDPSession(page);
    await page.goto("/dashboard");
    await page.getByRole("navigation", { name: "Primary" }).getByRole("link", { name: "Jobs" }).click();
    await expect(page).toHaveURL(/\/projects$/);
    await page.waitForTimeout(500);

    // A swipe that starts mid-screen is not a back swipe.
    await swipe(cdp, { x: 120, y: 360 }, { x: 330, y: 362 });
    await page.waitForTimeout(500);
    await expect(page).toHaveURL(/\/projects$/);

    // From the left edge, past the commit distance: back.
    await swipe(cdp, { x: 6, y: 360 }, { x: 200, y: 364 });
    await expect(page).toHaveURL(/\/dashboard\b/, { timeout: 10000 });
  });

  test("edge swipe back does nothing in a plain browser tab", async ({ page }) => {
    const cdp = await page.context().newCDPSession(page);
    await page.goto("/dashboard");
    await page.getByRole("navigation", { name: "Primary" }).getByRole("link", { name: "Jobs" }).click();
    await expect(page).toHaveURL(/\/projects$/);
    await page.waitForTimeout(500);
    await swipe(cdp, { x: 6, y: 360 }, { x: 200, y: 364 });
    await page.waitForTimeout(800);
    await expect(page).toHaveURL(/\/projects$/);
  });
});
