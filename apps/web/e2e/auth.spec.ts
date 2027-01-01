import { test, expect } from "@playwright/test";
import { DEMO, signIn } from "./helpers";

test.describe("Authentication", () => {
  test("landing page presents the sign-in workspace", async ({ page }) => {
    await page.goto("/");
    await expect(
      page.getByRole("heading", { name: "Sign in to your workspace" })
    ).toBeVisible();
    await expect(page.getByRole("tablist", { name: "Account role" })).toBeVisible();
  });

  test("student signs in and lands on the student portal", async ({ page }) => {
    await signIn(page, DEMO.student.email, DEMO.student.password);
    await expect(page).toHaveURL(/\/student$/);
    await expect(page.getByRole("heading", { name: "Welcome back" })).toBeVisible();
  });

  test("faculty signs in and lands on the faculty console", async ({ page }) => {
    await signIn(page, DEMO.faculty.email, DEMO.faculty.password);
    await expect(page).toHaveURL(/\/faculty$/);
    await expect(page.getByRole("heading", { name: "Faculty Overview" })).toBeVisible();
  });

  test("admin shares the faculty console", async ({ page }) => {
    await signIn(page, DEMO.admin.email, DEMO.admin.password);
    await expect(page).toHaveURL(/\/faculty$/);
    await expect(page.getByRole("heading", { name: "Faculty Overview" })).toBeVisible();
  });

  test("invalid credentials surface a friendly, non-leaky error", async ({ page }) => {
    await page.goto("/");
    await page.getByLabel("Institutional email").fill("nobody@university.edu");
    await page.locator("#password-input").fill("WrongPass123");
    await page.getByRole("button", { name: /Sign in as/ }).click();

    const alert = page.getByRole("alert").filter({ hasText: /invalid email or password/i });
    await expect(alert).toBeVisible();
    await expect(page).toHaveURL(/localhost:3000\/$/);
    // A rejected sign-in must never leave a usable session behind.
    expect(await page.evaluate(() => window.localStorage.getItem("veritas_token"))).toBeNull();
  });
});
