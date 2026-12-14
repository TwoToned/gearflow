import { devices, expect, test, type Page } from "@playwright/test";
import QRCode from "qrcode";
import { resetHarnessDb } from "./harness-db-reset";
import { addModelLineItem, createModel, createOrgSkipAll, createProject, harnessUser, registerNewUser } from "./harness-helpers";

/**
 * The scanner run on a phone (docs/designs/scanner-run-mode.md, Phases 1 and 1b): the camera opens ONCE and every
 * setting and question is handled inside it. The camera is a canvas stream the test draws QR codes of the job's own
 * tags onto, so the real WASM decoder, the page's scan pipeline and the self-hosted Convex writes all run for real.
 * Seeding runs on a desktop page (the Equipment add is desktop-shaped); the scanner runs in an iPhone 13 context with
 * the same session. Runs only against the seeded harness (E2E_HARNESS=1, docs/e2e-harness.md).
 */
/** Replace the camera with a canvas the test draws tags onto (`__showTag(dataUrl | null)`). */
const FAKE_CAMERA = () => {
  const w = window as unknown as { __showTag: (url: string | null) => Promise<void>; __img: HTMLImageElement | null };
  w.__img = null;
  w.__showTag = (url) => new Promise((resolve) => {
    if (!url) { w.__img = null; resolve(); return; }
    const img = new Image();
    img.onload = () => { w.__img = img; resolve(); };
    img.src = url;
  });
  const media = navigator.mediaDevices as MediaDevices & { getUserMedia: MediaDevices["getUserMedia"] };
  media.getUserMedia = async () => {
    const c = document.createElement("canvas");
    c.width = 640; c.height = 480;
    const ctx = c.getContext("2d")!;
    setInterval(() => {
      ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, 640, 480);
      if (w.__img) ctx.drawImage(w.__img, 200, 120, 240, 240);
    }, 40);
    return c.captureStream(20);
  };
};

/** Show one tag to the camera until the panel shows `expectText`, then clear the view (so the next tag is a new read). */
async function scanTag(page: Page, tag: string, expectText: string | RegExp) {
  const url = await QRCode.toDataURL(tag, { margin: 4, width: 240 });
  await page.evaluate((u) => (window as unknown as { __showTag: (u: string) => Promise<void> }).__showTag(u), url);
  await expect(page.getByRole("dialog").getByText(expectText).first()).toBeVisible({ timeout: 30000 });
  await page.evaluate(() => (window as unknown as { __showTag: (u: null) => Promise<void> }).__showTag(null));
  await page.waitForTimeout(1200);
}

async function createAssetTag(page: Page, modelName: string): Promise<string> {
  await page.goto("/assets/registry/new");
  await page.getByRole("button", { name: "Select a model" }).click();
  await page.getByPlaceholder("Type a model, Enter picks the top result").fill(modelName);
  await page.getByRole("button", { name: new RegExp(modelName) }).first().waitFor({ timeout: 40000 });
  await page.keyboard.press("Enter");
  await expect(page.locator("#asset-tag")).not.toHaveValue("", { timeout: 20000 });
  const tag = await page.locator("#asset-tag").inputValue();
  await page.getByRole("button", { name: "Create asset" }).click();
  await page.waitForURL(/\/assets\/registry\/(?!new$)[^/]+$/, { timeout: 20000 });
  return tag;
}

test.describe("harness: the scanner run on a phone", () => {
  test.skip(!process.env.E2E_HARNESS, "requires the seeded Convex harness (E2E_HARNESS=1)");
  test.beforeEach(async () => { await resetHarnessDb(); });

  test("pick into cases, then re-pack on Prepped, all without closing the camera", async ({ page: desk, browser }) => {
    test.setTimeout(300_000);
    const unique = Date.now();
    const modelA = `Run Spot ${unique}`;
    const modelB = `Run Wash ${unique}`;

    await registerNewUser(desk, harnessUser("scanner"));
    await createOrgSkipAll(desk, `Scanner Org ${unique}`);
    await createModel(desk, modelA);
    await createModel(desk, modelB);
    const tagA = await createAssetTag(desk, modelA);
    const tagB = await createAssetTag(desk, modelB);
    const projectId = await createProject(desk, `Scanner Run ${unique}`, `SR-${unique}`);
    await addModelLineItem(desk, projectId, modelA);
    await addModelLineItem(desk, projectId, modelB);

    const { defaultBrowserType: _webkit, ...iphone } = devices["iPhone 13"];
    const phone = await browser.newContext({ ...iphone, storageState: await desk.context().storageState() });
    const page = await phone.newPage();
    await page.addInitScript(FAKE_CAMERA);
    await page.goto(`/warehouse/${projectId}?stage=pick`);
    if (process.env.SCANNER_RUN_DEBUG) {
      await page.waitForTimeout(15000);
      await page.screenshot({ path: "test-results/scanner-run-0-page.png" });
      console.log(await page.locator("body").ariaSnapshot());
    }
    await page.getByRole("button", { name: "Scan with camera" }).first().click();
    const cam = page.getByRole("dialog");
    await expect(cam.getByRole("button", { name: /^Case: Planned/ })).toBeVisible({ timeout: 30000 });

    // To pick: a new case by name from the run bar, then pack A into it.
    await cam.getByRole("button", { name: /^Case: / }).click();
    await page.getByRole("menuitem", { name: "New case" }).click();
    await cam.getByLabel("Case name").fill("LX-02");
    await cam.getByRole("button", { name: "Create and pack into it" }).click();
    await expect(cam.getByRole("button", { name: "Case: LX-02. Change" })).toBeVisible({ timeout: 20000 });
    await scanTag(page, tagA, /Into case LX-02|Packed/);
    await page.screenshot({ path: "test-results/scanner-run-1-pick.png" });

    // B goes Loose; then a second case for the re-pack.
    await cam.getByRole("button", { name: /^Case: / }).click();
    await page.getByRole("menuitem", { name: /^Loose/ }).click();
    await scanTag(page, tagB, /Packed/);
    await cam.getByRole("button", { name: /^Case: / }).click();
    await page.getByRole("menuitem", { name: "New case" }).click();
    await cam.getByLabel("Case name").fill("LX-04");
    await cam.getByRole("button", { name: "Create and pack into it" }).click();
    await expect(cam.getByRole("button", { name: "Case: LX-04. Change" })).toBeVisible({ timeout: 20000 });

    // Prepped, from the panel's mode chip: re-pack is off until chosen.
    await cam.getByRole("button", { name: /^Scanning for: / }).click();
    await page.getByRole("menuitem", { name: /^Load out/ }).click();
    await expect(cam.getByRole("button", { name: "Scans: Load out. Change" })).toBeVisible({ timeout: 20000 });
    await cam.getByRole("button", { name: "Scans: Load out. Change" }).click();
    await page.getByRole("menuitem", { name: /^LX-04/ }).click();
    await expect(cam.getByRole("button", { name: "Scans: Re-pack into LX-04. Change" })).toBeVisible();

    // Loose B moves straight in, with Undo on the card.
    await scanTag(page, tagB, `Moved ${tagB} · ${modelB} into LX-04`);
    await expect(cam.getByRole("button", { name: "Undo" })).toBeVisible();
    await page.screenshot({ path: "test-results/scanner-run-2-moved.png" });

    // A is in LX-02: the card asks, reading pauses, and the answer moves it.
    const url = await QRCode.toDataURL(tagA, { margin: 4, width: 240 });
    await page.evaluate((u) => (window as unknown as { __showTag: (u: string) => Promise<void> }).__showTag(u), url);
    await expect(cam.getByText(`Move ${tagA} · ${modelA} to LX-04?`)).toBeVisible({ timeout: 30000 });
    await expect(cam.getByText(/Paused · answer below/)).toBeVisible();
    await page.evaluate(() => (window as unknown as { __showTag: (u: null) => Promise<void> }).__showTag(null));
    await page.screenshot({ path: "test-results/scanner-run-3-ask.png" });
    await cam.getByRole("button", { name: "Move to LX-04" }).click();
    await expect(cam.getByText(`Moved ${tagA} · ${modelA} into LX-04`)).toBeVisible({ timeout: 20000 });
    await expect(cam.getByText(/Paused · answer below/)).toHaveCount(0);

    // Back to Load out: a scan sends it out again.
    await cam.getByRole("button", { name: /^Scans: Re-pack/ }).click();
    await page.getByRole("menuitem", { name: /^Load out/ }).click();
    await scanTag(page, tagB, /Loading out|out/i);
    await page.screenshot({ path: "test-results/scanner-run-4-loadout.png" });

    // The camera closes only now; the table agrees: both were in LX-04, B went out.
    await page.getByRole("button", { name: /close/i }).first().click();
    await expect(page.getByRole("toolbar", { name: "Job stage" }).getByRole("button", { name: /^1 Out$/ })).toBeVisible({ timeout: 30000 });
  });
});
