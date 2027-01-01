import { test, expect } from "@playwright/test";
import { DEMO, signIn } from "./helpers";

test.describe("Faculty journey", () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page, DEMO.faculty.email, DEMO.faculty.password);
    await expect(page).toHaveURL(/\/faculty$/);
  });

  test("overview renders KPIs and the seeded submission queue", async ({ page }) => {
    await expect(page.getByRole("heading", { name: "Faculty Overview" })).toBeVisible();
    await expect(page.getByText("Total Submissions")).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Recent student submissions" })
    ).toBeVisible();
    // The demo seed publishes curated A/B/C submissions.
    await expect(page.locator("table tbody tr").first()).toBeVisible();
  });

  test("submission filters and search narrow the queue", async ({ page }) => {
    await expect(page.locator("table tbody tr").first()).toBeVisible();

    await page.getByLabel("Search submissions").fill("zzz-no-such-student");
    await expect(page.getByText("No submissions match the current filters.")).toBeVisible();

    await page.getByLabel("Search submissions").fill("Sample");
    await expect(page.locator("table tbody tr").first()).toBeVisible();
  });

  test("faculty can open every console page", async ({ page }) => {
    const pages: [string, string][] = [
      ["/faculty/assessments", "Manage Assessments"],
      ["/faculty/analytics", "Assessment Analytics"],
      ["/faculty/compare", "Student Comparison"],
      ["/faculty/questions", "Question Bank"],
      ["/faculty/students", "Student Management"],
      ["/status", "System Status"],
      ["/account", "Account"],
    ];
    for (const [path, heading] of pages) {
      await page.goto(path);
      await expect(page.getByRole("heading", { name: heading })).toBeVisible();
    }
  });

  test("assessment lifecycle page lists the seeded assessments", async ({ page }) => {
    await page.goto("/faculty/assessments");
    await expect(page.getByText(/CS201/i).first()).toBeVisible();
  });
});
