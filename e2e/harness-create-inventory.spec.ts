import { expect, test } from "@playwright/test";
import { resetHarnessDb } from "./harness-db-reset";

/**
 * Create inventory (docs/critical-flows.md flow #10, POLICY.md R-8.8.3), as
 * its own standalone flow rather than only exercised implicitly as setup
 * inside e2e/harness-revenue-path.spec.ts. Proves a model + serialized asset
 * can be created and that the asset tag is server-generated (not user
 * input — there's no field for it anywhere in the create form). Runs ONLY
 * against the seeded verification harness (self-hosted Convex + a fresh
 * Better Auth DB) — start it with `bash scripts/e2e-harness-up.sh` and run
 * with `E2E_HARNESS=1`. See docs/e2e-harness.md.
 */
test.describe("harness: create inventory", () => {
  test.skip(!process.env.E2E_HARNESS, "requires the seeded Convex harness (E2E_HARNESS=1)");

  // #1118: this file "won" the org-creation-bootstrap race purely by run
  // order, per its own issue's exit criteria ("consider whether
  // harness-create-inventory.spec.ts needs the same treatment") — give it
  // its own DB isolation too so passing here never depends on being first.
  test.beforeEach(async () => {
    await resetHarnessDb();
  });

  test("create a model -> create a serialized asset -> asset tag generated", async ({
    page,
  }) => {
    // Playwright's default test timeout is 30s for the WHOLE test, not per
    // step — this chains register -> onboard -> model -> asset across 4 page
    // loads, each hitting Postgres + Convex; under CI's observed latency that
    // can exceed 30s even though each step alone fits its own 20s expect
    // (see the identical comment/timeout on harness-revenue-path.spec.ts).
    test.setTimeout(120_000);

    const unique = Date.now();
    const email = `e2e+inventory-${unique}@harness.local`;
    const modelName = `E2E Inventory Model ${unique}`;

    await test.step("register (first user bootstraps as admin)", async () => {
      await page.goto("/register");
      await page.getByLabel(/name/i).first().fill("Inventory Test");
      await page.getByLabel(/email/i).first().fill(email);
      await page.getByLabel(/password/i).first().fill("harness-password-123");
      await page
        .getByRole("button", { name: /create|register|sign up/i })
        .first()
        .click();
      // A fresh registration with no org lands on the create-vs-join fork
      // (/welcome, #1092) rather than an authenticated dashboard directly.
      await expect(page).toHaveURL(/\/(dashboard|welcome)\b/, { timeout: 20000 });
    });

    await test.step("complete onboarding (create the org) if needed", async () => {
      if (new URL(page.url()).pathname === "/welcome") {
        await page.getByRole("button", { name: "Set up a new company" }).click();
        await expect(page).toHaveURL(/\/setup\b/, { timeout: 20000 });
      }
      if (new URL(page.url()).pathname === "/setup") {
        await page.getByLabel("Company name").fill(`Inventory Org ${unique}`);
        await page.getByRole("button", { name: "Create company" }).click();
        // Step 1's success lands on step 2 ("where you operate", C2 #1099),
        // step 3 ("your brand", C3 #1101), step 4 ("how you work", C4
        // #1102), then step 5 ("your team & your gear", C5 #1103), all
        // still at /setup — skip all four, only the name is required (D3).
        await page.getByRole("button", { name: "Skip for now" }).click();
        await page.getByRole("button", { name: "Skip for now" }).click();
        await page.getByRole("button", { name: "Skip for now" }).click();
        await page.getByRole("button", { name: "Skip for now" }).click();
        await expect(page).toHaveURL(/\/dashboard\b/, { timeout: 20000 });
      }
    });

    await test.step("create an equipment model", async () => {
      await page.goto("/assets/models/new");
      await page.getByPlaceholder("e.g. Shure SM58").fill(modelName);
      await page.getByRole("button", { name: "Create model" }).click();
      await expect(page).toHaveURL(/\/assets\/models\/(?!new$)[^/]+$/, { timeout: 20000 });
    });

    await test.step("create a serialized asset for the model -> asset tag generated", async () => {
      await page.goto("/assets/registry/new");
      await page.getByRole("button", { name: "Select a model" }).click();
      await page.getByPlaceholder("Type a model, Enter picks the top result").fill(modelName);
      // Enter does nothing while the filtered list is empty (the just-created model may not have reached the lookups yet): wait for its option first.
      await page.getByRole("button", { name: new RegExp(modelName) }).first().waitFor({ timeout: 40000 });
      await page.keyboard.press("Enter");
      // The tag is required and prefilled asynchronously: Create before it lands fails validation.
      await expect(page.locator("#asset-tag")).not.toHaveValue("", { timeout: 20000 });
      await page.getByRole("button", { name: "Create asset" }).click();
      await expect(page).toHaveURL(/\/assets\/registry\/(?!new$)[^/]+$/, { timeout: 20000 });

      // Asset tag is server-generated (no field for it in the create form
      // above) — a prefix + zero-padded counter (default "ASSET0001", see
      // src/server/settings.ts), rendered in the registry detail page's
      // "Asset tag" row.
      // The top bar also carries the tag as a phone-only (md:hidden) title, so
      // pick the visible match rather than the first in DOM order.
      await expect(page.getByText(/^[A-Z]+-?\d{3,}$/).filter({ visible: true }).first()).toBeVisible({ timeout: 20000 });
    });
  });
});
