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
  try {
    await expect(page.getByRole("dialog").getByText(expectText).first()).toBeVisible({ timeout: 30000 });
  } catch (e) {
    await page.screenshot({ path: `test-results/scanner-run-failed-${tag}.png` });
    throw e;
  }
  await page.evaluate(() => (window as unknown as { __showTag: (u: null) => Promise<void> }).__showTag(null));
  await page.waitForTimeout(1200);
}

/** Show a tag (or nothing) to the fake camera. */
async function showTag(page: Page, tag: string | null) {
  const url = tag ? await QRCode.toDataURL(tag, { margin: 4, width: 240 }) : null;
  await page.evaluate((u) => (window as unknown as { __showTag: (u: string | null) => Promise<void> }).__showTag(u), url);
  if (!tag) await page.waitForTimeout(1200);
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

/** A pass/fail check in the library. */
async function createCheckItem(page: Page, label: string) {
  await page.goto("/settings/check-items");
  await page.getByRole("button", { name: "Add check item" }).click();
  await page.getByPlaceholder("e.g. Power cable intact").fill(label);
  await page.getByRole("button", { name: "Create", exact: true }).click();
  await expect(page.getByText(label).first()).toBeVisible({ timeout: 20000 });
}

/** Assigns a library check to the model whose page is `modelUrl`. */
async function addCheckToModel(page: Page, modelUrl: string, label: string) {
  await page.goto(`${modelUrl}?tab=checks`);
  await page.getByRole("button", { name: "+ Add check" }).click();
  await page.getByRole("dialog").getByRole("button", { name: new RegExp(label) }).click();
  await expect(page.getByText("Check added").first()).toBeVisible({ timeout: 20000 });
  await page.keyboard.press("Escape");
}

/** A free-text DEFAULT accessory on the model whose page is `modelUrl` (it auto-attaches to new lines). */
async function addCustomAccessory(page: Page, modelUrl: string, name: string) {
  await page.goto(modelUrl);
  await page.getByRole("button", { name: "Add accessories" }).first().click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Custom accessory name").fill(name);
  await dialog.getByRole("button", { name: "Add", exact: true }).last().click();
  await expect(dialog.getByText(name).first()).toBeVisible({ timeout: 20000 });
  await page.keyboard.press("Escape");
}

/** Pass every check on the panel's form and pack the item. */
async function passAndPack(page: Page) {
  const form = page.getByTestId("scanner-check-form");
  await form.getByRole("button", { name: "Pass", exact: true }).first().click();
  await form.getByRole("button", { name: "Pack item" }).click();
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
    await page.getByRole("button", { name: "Scan gear to prep" }).click();
    const cam = page.getByRole("dialog");
    await expect(cam.getByRole("button", { name: /^Case: Planned/ })).toBeVisible({ timeout: 30000 });

    // To pick: a new case by name from the run bar, then pack A into it.
    await cam.getByRole("button", { name: /^Case: / }).click();
    await page.getByRole("menuitem", { name: "New case" }).click();
    await cam.getByLabel("Case name").fill("LX-02");
    await cam.getByRole("button", { name: "Create and pack into it" }).click();
    await expect(cam.getByRole("button", { name: "Case: LX-02. Change" })).toBeVisible({ timeout: 20000 });
    await scanTag(page, tagA, `Into case LX-02. That's 1 of 1 ${modelA}, so the line is done.`);
    await page.screenshot({ path: "test-results/scanner-run-1-pick.png" });

    // B goes Loose; then a second case for the re-pack.
    await cam.getByRole("button", { name: /^Case: / }).click();
    await page.getByRole("menuitem", { name: /^Loose/ }).click();
    await scanTag(page, tagB, `That's 1 of 1 ${modelB}, so the line is done.`);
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
    await scanTag(page, tagB, `${tagB} · ${modelB}`);
    await page.screenshot({ path: "test-results/scanner-run-4-loadout.png" });

    // The camera closes only now; the table agrees: both were in LX-04, B went out.
    await page.getByRole("button", { name: /close/i }).first().click();
    await expect(page.getByRole("toolbar", { name: "Job stage" }).getByRole("button", { name: /^1 Out$/ })).toBeVisible({ timeout: 30000 });
  });

  test("checks without closing the camera: held, run in the panel, skip, scan to jump, back, as I scan", async ({ page: desk, browser }) => {
    test.setTimeout(300_000);
    const unique = Date.now();
    const modelC = `Chk Spot ${unique}`;
    const modelD = `Chk Wash ${unique}`;

    await registerNewUser(desk, harnessUser("scanchk"));
    await createOrgSkipAll(desk, `Scanner Checks ${unique}`);
    await createModel(desk, modelC);
    const urlC = desk.url();
    await createModel(desk, modelD);
    const urlD = desk.url();
    await createCheckItem(desk, `Lens clean ${unique}`);
    await addCheckToModel(desk, urlC, `Lens clean ${unique}`);
    await addCheckToModel(desk, urlD, `Lens clean ${unique}`);
    const tagC = await createAssetTag(desk, modelC);
    const tagD = await createAssetTag(desk, modelD);
    const projectId = await createProject(desk, `Scanner Checks ${unique}`, `SC-${unique}`);
    await addModelLineItem(desk, projectId, modelC);
    await addModelLineItem(desk, projectId, modelD);

    const { defaultBrowserType: _webkit, ...iphone } = devices["iPhone 13"];
    const phone = await browser.newContext({ ...iphone, storageState: await desk.context().storageState() });
    const page = await phone.newPage();
    await page.addInitScript(FAKE_CAMERA);
    await page.goto(`/warehouse/${projectId}?stage=pick`);
    await page.getByRole("button", { name: "Scan gear to prep" }).click();
    const cam = page.getByRole("dialog");
    await expect(cam.getByRole("button", { name: /^More settings: Checks Ask/ })).toBeVisible({ timeout: 30000 });

    // Bulk after: both scans are held as `n to check`; nothing packs yet.
    await cam.getByRole("button", { name: /^More settings: Checks Ask/ }).click();
    await page.getByRole("menuitem", { name: /^Bulk after/ }).click();
    await scanTag(page, tagC, "1 to check");
    await scanTag(page, tagD, "2 to check");
    await page.screenshot({ path: "test-results/scanner-checks-1-held.png" });

    // The check run, in the panel: C first; Skip sends it back; scanning C (in your hand) jumps to it.
    await cam.getByRole("button", { name: "Run checks ›" }).click();
    const form = page.getByTestId("scanner-check-form");
    await expect(form.getByText(tagC)).toBeVisible({ timeout: 20000 });
    await form.getByRole("button", { name: "Skip for now" }).click();
    await expect(form.getByText(tagD)).toBeVisible();
    await showTag(page, tagC);
    await expect(form.getByText(tagC)).toBeVisible({ timeout: 30000 });
    await showTag(page, null);
    await page.screenshot({ path: "test-results/scanner-checks-2-run.png" });
    await passAndPack(page);
    await expect(form.getByText(tagD)).toBeVisible({ timeout: 20000 });

    // Back to scanning keeps D's check.
    await form.getByRole("button", { name: "Back to scanning" }).click();
    await expect(cam.getByText("1 to check")).toBeVisible();

    // As I scan: D's check opens at once; reading pauses until it is done.
    await cam.getByRole("button", { name: /^More settings: / }).click();
    await page.getByRole("menuitem", { name: /^As I scan/ }).click();
    await cam.getByRole("button", { name: "Run checks ›" }).click();
    await expect(form.getByText(tagD)).toBeVisible({ timeout: 20000 });
    await expect(cam.getByText(/Paused · finish the check below/)).toBeVisible();
    await page.screenshot({ path: "test-results/scanner-checks-3-single.png" });
    await passAndPack(page);
    await expect(form).toHaveCount(0, { timeout: 20000 });
    await expect(cam.getByText(/Paused/)).toHaveCount(0);

    await page.getByRole("button", { name: /close/i }).first().click();
    await expect(page.getByRole("toolbar", { name: "Job stage" }).getByRole("button", { name: /^2 Prepped$/ })).toBeVisible({ timeout: 30000 });
  });

  test("accessories without closing the camera: the chip answers picks, the deploy gate is a card", async ({ page: desk, browser }) => {
    test.setTimeout(300_000);
    const unique = Date.now();
    const modelS = `Acc Spot ${unique}`;

    await registerNewUser(desk, harnessUser("scanacc"));
    await createOrgSkipAll(desk, `Scanner Acc ${unique}`);
    const modelT = `Acc Wash ${unique}`;
    await createModel(desk, modelS);
    await addCustomAccessory(desk, desk.url(), "Power lead");
    await createModel(desk, modelT);
    await addCustomAccessory(desk, desk.url(), "Power lead");
    const tag1 = await createAssetTag(desk, modelS);
    const tag2 = await createAssetTag(desk, modelT);
    const projectId = await createProject(desk, `Scanner Acc ${unique}`, `SA-${unique}`);
    await addModelLineItem(desk, projectId, modelS);
    await addModelLineItem(desk, projectId, modelT);

    const { defaultBrowserType: _webkit, ...iphone } = devices["iPhone 13"];
    const phone = await browser.newContext({ ...iphone, storageState: await desk.context().storageState() });
    const page = await phone.newPage();
    await page.addInitScript(FAKE_CAMERA);
    await page.goto(`/warehouse/${projectId}?stage=pick`);
    await page.getByRole("button", { name: "Scan gear to prep" }).click();
    const cam = page.getByRole("dialog");
    await expect(cam.getByRole("button", { name: /^More settings: .*Accessories Ask/ })).toBeVisible({ timeout: 30000 });
    // The pick list shows each item's accessories under it.
    await expect(cam.getByRole("list", { name: "Accessories" }).first()).toContainText("Power lead", { timeout: 20000 });
    await page.screenshot({ path: "test-results/scanner-acc-0-picklist.png" });

    // Item only: the scan packs the item alone, no card.
    await cam.getByRole("button", { name: /^More settings: .*Accessories Ask/ }).click();
    await page.getByRole("menuitem", { name: /^Item only/ }).click();
    await scanTag(page, tag1, `That's 1 of 1 ${modelS}, so the line is done.`);
    await expect(cam.getByText("Confirm accessories")).toHaveCount(0);

    // Ask: the card, in the panel.
    await cam.getByRole("button", { name: /^More settings: .*Accessories Item only/ }).click();
    await page.getByRole("menuitem", { name: /^Ask/ }).click();
    await scanTag(page, tag2, "Confirm accessories");
    await page.screenshot({ path: "test-results/scanner-acc-1-ask.png" });
    await cam.getByRole("button", { name: "Prep with 1 accessory" }).click();
    await expect(cam.getByText("Confirm accessories")).toHaveCount(0, { timeout: 20000 });

    // Prepped: tag1's power lead was left at pick, so load-out asks, as a card in the panel.
    await cam.getByRole("button", { name: /^Scanning for: / }).click();
    await page.getByRole("menuitem", { name: /^Load out/ }).click();
    await expect(cam.getByRole("button", { name: /^More settings: .*Accessories Ask/ })).toBeVisible({ timeout: 20000 });
    await scanTag(page, tag1, "Accessories not packed");
    const gate = cam.getByRole("region", { name: "Accessories not packed" });
    await gate.getByRole("button", { name: "Leave" }).click();
    await gate.getByRole("button", { name: "Still charging" }).click();
    await page.screenshot({ path: "test-results/scanner-acc-2-gate.png" });
    await gate.getByRole("button", { name: "Deploy" }).click();
    await expect(gate).toHaveCount(0, { timeout: 20000 });
    await scanTag(page, tag2, new RegExp(tag2));

    await page.getByRole("button", { name: /close/i }).first().click();
    await expect(page.getByRole("toolbar", { name: "Job stage" }).getByRole("button", { name: /^2 Out$/ })).toBeVisible({ timeout: 30000 });
  });

  test("finish a pick and send it out from the Done card, then receive it damaged, all in the camera", async ({ page: desk, browser }) => {
    test.setTimeout(300_000);
    const unique = Date.now();
    const modelE = `Done Spot ${unique}`;

    await registerNewUser(desk, harnessUser("scandone"));
    await createOrgSkipAll(desk, `Scanner Done ${unique}`);
    await createModel(desk, modelE);
    const tagE = await createAssetTag(desk, modelE);
    const projectId = await createProject(desk, `Scanner Done ${unique}`, `SD-${unique}`);
    await addModelLineItem(desk, projectId, modelE);

    const { defaultBrowserType: _webkit, ...iphone } = devices["iPhone 13"];
    const phone = await browser.newContext({ ...iphone, storageState: await desk.context().storageState() });
    const page = await phone.newPage();
    await page.addInitScript(FAKE_CAMERA);
    await page.goto(`/warehouse/${projectId}?stage=pick`);
    await page.getByRole("button", { name: "Scan gear to prep" }).click();
    const cam = page.getByRole("dialog");
    await scanTag(page, tagE, `That's 1 of 1 ${modelE}, so the line is done.`);

    // The Done card: Deploy all 1 runs the Prepped stage's own verb without leaving the camera.
    await cam.getByRole("button", { name: "Deploy all 1" }).click();
    await page.screenshot({ path: "test-results/scanner-done-1-deploy.png" });

    // Returns: the Condition chip sets what received scans save as.
    await cam.getByRole("button", { name: /^Scanning for: / }).click();
    await page.getByRole("menuitem", { name: /^Returns Back from this job/ }).click();
    await cam.getByRole("button", { name: "Condition: Good. Change" }).click();
    await page.getByRole("menuitem", { name: /^Damaged/ }).click();
    await cam.getByLabel("Return note").fill("Cracked lens");
    await page.screenshot({ path: "test-results/scanner-done-2-condition.png" });
    await scanTag(page, tagE, new RegExp(tagE));

    await page.getByRole("button", { name: /close/i }).first().click();
    await expect(page.getByRole("toolbar", { name: "Job stage" }).getByRole("button", { name: /^1 Returned$/ })).toBeVisible({ timeout: 30000 });
    await expect(page.getByText(/Received scans save as/)).toContainText("damaged");
  });

  test("gear the job doesn't need goes on as an internal item from the card, in one tap, with Undo", async ({ page: desk, browser }) => {
    test.setTimeout(300_000);
    const unique = Date.now();
    const modelW = `Int Amp ${unique}`;
    const modelX = `Int Hazer ${unique}`;

    await registerNewUser(desk, harnessUser("scanint"));
    await createOrgSkipAll(desk, `Scanner Int ${unique}`);
    await createModel(desk, modelW);
    await createModel(desk, modelX);
    const wanted = await createAssetTag(desk, modelW);
    const spare = await createAssetTag(desk, modelW);
    const foreign = await createAssetTag(desk, modelX);
    const projectId = await createProject(desk, `Scanner Int ${unique}`, `SI-${unique}`);
    await addModelLineItem(desk, projectId, modelW);

    const { defaultBrowserType: _webkit, ...iphone } = devices["iPhone 13"];
    const phone = await browser.newContext({ ...iphone, storageState: await desk.context().storageState() });
    const page = await phone.newPage();
    await page.addInitScript(FAKE_CAMERA);
    await page.goto(`/warehouse/${projectId}?stage=pick`);
    await page.getByRole("button", { name: "Scan gear to prep" }).click();
    const cam = page.getByRole("dialog");
    await scanTag(page, wanted, `That's 1 of 1 ${modelW}, so the line is done.`);

    // The job has every one it asks for: the spare unit goes on as Internal and is packed, no second scan.
    await scanTag(page, spare, "This job already has every one it asks for.");
    const add = cam.getByRole("button", { name: "Add as internal item" });
    await expect(add).toBeInViewport();
    await expect(cam.getByRole("button", { name: "Leave it off" })).toBeInViewport();
    await page.screenshot({ path: "test-results/scanner-internal-1-offer.png" });
    await add.click();
    await expect(cam.getByText(`Added as Internal: ${modelW}`)).toBeVisible({ timeout: 20000 });
    await expect(cam.getByText("All 2 packed.")).toBeVisible({ timeout: 20000 });
    await page.screenshot({ path: "test-results/scanner-internal-2-added.png" });

    // A model the job doesn't ask for at all: added, then undone from the card.
    await scanTag(page, foreign, "This job doesn't ask for it.");
    await add.click();
    await expect(cam.getByText("All 3 packed.")).toBeVisible({ timeout: 20000 });
    await cam.getByRole("button", { name: "Undo" }).click();
    await expect(cam.getByText("All 2 packed.")).toBeVisible({ timeout: 20000 });
    await expect(cam.getByText("This job doesn't ask for it.")).toBeVisible();

    await page.getByRole("button", { name: /close/i }).first().click();
    await expect(page.getByRole("toolbar", { name: "Job stage" }).getByRole("button", { name: /^2 Prepped$/ })).toBeVisible({ timeout: 30000 });
  });

  test("the run's chips are remembered for the user, start on the office default, and the iPad panel is wider", async ({ page: desk, browser }) => {
    test.setTimeout(300_000);
    const unique = Date.now();
    const modelR = `Mem Spot ${unique}`;

    await registerNewUser(desk, harnessUser("scanmem"));
    await createOrgSkipAll(desk, `Scanner Mem ${unique}`);
    // The office default: Settings → Assets → Scanner.
    await desk.goto("/settings/assets");
    await desk.getByLabel("Accessories on a pick scan").click();
    await desk.getByRole("option", { name: /^Defaults/ }).click();
    await desk.getByRole("button", { name: "Save changes" }).click();
    await expect(desk.getByText("Settings saved")).toBeVisible({ timeout: 20000 });
    await createModel(desk, modelR);
    await createAssetTag(desk, modelR);
    const projectId = await createProject(desk, `Scanner Mem ${unique}`, `SM-${unique}`);
    await addModelLineItem(desk, projectId, modelR);

    const { defaultBrowserType: _webkit, ...iphone } = devices["iPhone 13"];
    const phone = await browser.newContext({ ...iphone, storageState: await desk.context().storageState() });
    const page = await phone.newPage();
    await page.addInitScript(FAKE_CAMERA);
    await page.goto(`/warehouse/${projectId}?stage=pick`);
    await page.getByRole("button", { name: "Scan gear to prep" }).click();
    let cam = page.getByRole("dialog");
    // No choice of their own yet: the office default, and no way "back" to it.
    await cam.getByRole("button", { name: /^More settings: .*Accessories Defaults/ }).click({ timeout: 30000 });
    await expect(page.getByText("Use the office default")).toHaveCount(0);
    await page.getByRole("menuitem", { name: /^Item only/ }).click();
    await cam.getByRole("button", { name: /^More settings: Checks Ask/ }).click();
    await page.getByRole("menuitem", { name: /^Bulk after/ }).click();
    await expect(cam.getByRole("button", { name: /^More settings: Checks Bulk after/ })).toBeVisible();

    // Remembered across a reload (a fresh page, the same user).
    await page.getByRole("button", { name: /close/i }).first().click();
    await page.reload();
    await page.getByRole("button", { name: "Scan gear to prep" }).click();
    cam = page.getByRole("dialog");
    await expect(cam.getByRole("button", { name: /^More settings: .*Accessories Item only/ })).toBeVisible({ timeout: 30000 });
    await expect(cam.getByRole("button", { name: /^More settings: Checks Bulk after/ })).toBeVisible();

    // Back to the office default.
    await cam.getByRole("button", { name: /^More settings: .*Accessories Item only/ }).click();
    await page.getByRole("menuitem", { name: /^Use the office default/ }).click();
    await expect(cam.getByRole("button", { name: /^More settings: .*Accessories Defaults/ })).toBeVisible();
    await page.screenshot({ path: "test-results/scanner-mem-phone.png" });

    // iPad (portrait, side-by-side layout): the panel column is 360–420px.
    const { defaultBrowserType: _w2, ...ipad } = devices["iPad Pro 11"];
    const tablet = await browser.newContext({ ...ipad, storageState: await desk.context().storageState() });
    const pad = await tablet.newPage();
    await pad.addInitScript(FAKE_CAMERA);
    await pad.goto(`/warehouse/${projectId}?stage=pick`);
    await pad.getByRole("button", { name: "Scan gear to prep" }).click();
    const panel = pad.getByRole("dialog").getByRole("button", { name: /^More settings: .*Accessories Defaults/ });
    await expect(panel).toBeVisible({ timeout: 30000 });
    const width = await panel.evaluate((el) => {
      let n: HTMLElement | null = el as HTMLElement;
      while (n && !(n.parentElement && getComputedStyle(n.parentElement).display === "grid")) n = n.parentElement;
      return n ? n.getBoundingClientRect().width : 0;
    });
    expect(width).toBeGreaterThanOrEqual(360);
    expect(width).toBeLessThanOrEqual(421);
    await pad.screenshot({ path: "test-results/scanner-mem-ipad.png" });
  });
  test("compact on a phone, and the bottom bar's Scan outside a job is the same scanner", async ({ page: desk, browser }) => {
    test.setTimeout(300_000);
    const unique = Date.now();
    const model = `Nav Spot ${unique}`;
    await registerNewUser(desk, harnessUser("scanner-nav"));
    await createOrgSkipAll(desk, `Scanner Nav Org ${unique}`);
    await createModel(desk, model);
    const tag = await createAssetTag(desk, model);
    const projectId = await createProject(desk, `Scanner Nav ${unique}`, `SN-${unique}`);
    await addModelLineItem(desk, projectId, model);

    const { defaultBrowserType: _webkit, ...iphone } = devices["iPhone 13"];
    const phone = await browser.newContext({ ...iphone, storageState: await desk.context().storageState() });
    const page = await phone.newPage();
    await page.addInitScript(FAKE_CAMERA);

    // The job's scanner: one row of pill · Case · ⋯, no footer, and the camera keeps most of the screen.
    await page.goto(`/warehouse/${projectId}?stage=pick`);
    await page.getByRole("button", { name: "Scan gear to prep" }).click();
    const cam = page.getByRole("dialog");
    const pill = cam.getByRole("button", { name: /^Scanning for: / });
    const caseChip = cam.getByRole("button", { name: /^Case: / });
    const more = cam.getByRole("button", { name: /^More settings: / });
    await expect(more).toBeVisible({ timeout: 30000 });
    const [p, c, m] = await Promise.all([pill.boundingBox(), caseChip.boundingBox(), more.boundingBox()]);
    expect(Math.abs(p!.y - c!.y)).toBeLessThan(4);
    expect(Math.abs(p!.y - m!.y)).toBeLessThan(4);
    await expect(cam.getByRole("button", { name: "Done" })).toHaveCount(0);
    const video = await cam.locator("video").boundingBox();
    expect(video!.height).toBeGreaterThan((iphone.viewport!.height) * 0.4);
    await scanTag(page, tag, `That's 1 of 1 ${model}, so the line is done.`);
    await page.screenshot({ path: "test-results/scanner-compact-job.png" });
    await page.getByRole("button", { name: /close/i }).first().click();

    // Home: the bottom bar's Scan is the same pill and card; the tag's job offers its next stage.
    await page.goto("/dashboard");
    await page.getByRole("navigation", { name: "Primary" }).getByRole("button", { name: "Scan" }).click();
    const nav = page.getByRole("dialog");
    await expect(nav.getByRole("button", { name: "Scanning for: Look up a tag. Change" })).toBeVisible({ timeout: 30000 });
    await scanTag(page, tag, `Asset ${tag}`);
    const loadOut = nav.getByRole("link", { name: "Load out ›" });
    await expect(loadOut).toBeVisible({ timeout: 20000 });
    await page.screenshot({ path: "test-results/scanner-compact-nav.png" });
    await loadOut.click();
    await page.waitForURL(new RegExp(`/warehouse/${projectId}\\?stage=prepped`), { timeout: 30000 });
    await expect(page.getByRole("dialog")).toHaveCount(0);
  });
});
