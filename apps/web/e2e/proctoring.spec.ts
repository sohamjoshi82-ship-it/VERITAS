import { test, expect } from "@playwright/test";
import { DEMO, signIn } from "./helpers";

/**
 * Regression coverage for the proctoring guard on the submission form.
 *
 * A student must be able to open the required OS file picker without being
 * penalised, while a genuine switch away from the assessment must still count.
 */
test.describe("Proctoring on the submission form", () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page, DEMO.student.email, DEMO.student.password);
    await expect(page).toHaveURL(/\/student$/);
    await page.goto("/student/submit");
    await expect(
      page.getByRole("heading", { name: "Submit Python Assignment" })
    ).toBeVisible();
  });

  test("opening the required file picker does not count as a violation", async ({
    page,
  }) => {
    const fileLabel = page.locator('label:has(input[type="file"])');

    // Earliest interaction that opens the picker, then the dialog stealing
    // focus, then the window coming back when the dialog closes.
    await fileLabel.dispatchEvent("pointerdown");
    await page.evaluate(() => window.dispatchEvent(new Event("blur")));

    // Wait past the blur grace window while the (dialog) window is still open.
    await page.waitForTimeout(700);

    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await page.setInputFiles('input[type="file"]', {
      name: "demo_stack.py",
      mimeType: "text/x-python",
      buffer: Buffer.from("class Stack:\n    def __init__(self):\n        self.items = []\n"),
    });

    // No warning overlay and no warning badge should have been recorded.
    await expect(page.getByRole("alertdialog")).toHaveCount(0);
    await expect(page.getByText(/Warnings:\s*\d/)).toHaveCount(0);
    await expect(page.getByText("Ready to submit")).toBeVisible();
  });

  test("a genuine tab switch is still recorded as a violation", async ({ page }) => {
    await page.evaluate(() => {
      Object.defineProperty(document, "hidden", {
        configurable: true,
        get: () => true,
      });
      document.dispatchEvent(new Event("visibilitychange"));
    });

    const warning = page.getByRole("alertdialog");
    await expect(warning).toBeVisible();
    await expect(
      page.getByRole("heading", { name: /Focus Lost During Submission/ })
    ).toBeVisible();
  });

  test("a genuine switch away from the window is still recorded", async ({ page }) => {
    // Blur that is not followed by a focus event within the grace window models
    // switching to another application.
    await page.evaluate(() => window.dispatchEvent(new Event("blur")));

    const warning = page.getByRole("alertdialog");
    await expect(warning).toBeVisible();
    await expect(
      page.getByRole("heading", { name: /Focus Lost During Submission/ })
    ).toBeVisible();
  });
});
