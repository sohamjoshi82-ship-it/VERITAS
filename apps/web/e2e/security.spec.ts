import { test, expect } from "@playwright/test";
import { DEMO, signIn } from "./helpers";

test.describe("Access control and resilience", () => {
  test("anonymous visitors are bounced from protected routes to sign-in", async ({ page }) => {
    for (const path of ["/faculty", "/student", "/status", "/faculty/analytics"]) {
      await page.goto(path);
      await expect(page).toHaveURL(/localhost:3000\/$/);
      await expect(
        page.getByRole("heading", { name: "Sign in to your workspace" })
      ).toBeVisible();
    }
  });

  test("an unknown path renders the not-found page for a signed-in user", async ({ page }) => {
    await signIn(page, DEMO.faculty.email, DEMO.faculty.password);
    await page.goto("/definitely-not-a-route");
    await expect(page.getByRole("heading", { name: "Page not found" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Back to dashboard" })).toBeVisible();
  });

  test("signing out clears the session and returns to sign-in", async ({ page }) => {
    await signIn(page, DEMO.faculty.email, DEMO.faculty.password);
    await expect(page).toHaveURL(/\/faculty$/);
    await page.getByRole("button", { name: /sign out/i }).click();
    await expect(page).toHaveURL(/localhost:3000\/$/);
    const token = await page.evaluate(() => window.localStorage.getItem("veritas_token"));
    expect(token).toBeNull();
  });
});
