import { test, expect } from "@playwright/test";
import { DEMO, signIn } from "./helpers";

test.describe("Student journey", () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page, DEMO.student.email, DEMO.student.password);
    await expect(page).toHaveURL(/\/student$/);
  });

  test("dashboard shows the welcome banner and assessment pipeline", async ({ page }) => {
    await expect(page.getByRole("heading", { name: "Welcome back" })).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Upcoming assessments" })
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Recently submitted" })
    ).toBeVisible();
  });

  test("student can open every portal page", async ({ page }) => {
    const pages: [string, string][] = [
      ["/student/submit", "Submit Python Assignment"],
      ["/student/performance", "Performance"],
      ["/student/history", "Assessment History"],
      ["/student/portfolio", "Learning Portfolio"],
      ["/account", "Account"],
    ];
    for (const [path, heading] of pages) {
      await page.goto(path);
      await expect(page.getByRole("heading", { name: heading })).toBeVisible();
    }
  });

  test("student cannot reach staff-only surfaces", async ({ page }) => {
    await page.goto("/status");
    await expect(page).toHaveURL(/\/student$/);
    await page.goto("/faculty/analytics");
    await expect(page).toHaveURL(/\/student$/);
    await page.goto("/faculty/students");
    await expect(page).toHaveURL(/\/student$/);
  });
});
