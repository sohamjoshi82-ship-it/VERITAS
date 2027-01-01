import type { Page } from "@playwright/test";

/** Demo identities created by POST /demo/seed (see apps/api/app/routers/demo.py). */
export const DEMO = {
  admin: { email: "admin@university.edu", password: "Admin@12345" },
  faculty: { email: "faculty@university.edu", password: "Faculty@12345" },
  student: { email: "alex.chen@university.edu", password: "Student@12345" },
} as const;

/** Signs in through the real landing-page form and waits until the session persists. */
export async function signIn(
  page: Page,
  email: string,
  password: string
): Promise<void> {
  await page.goto("/");
  await page.getByLabel("Institutional email").fill(email);
  await page.locator("#password-input").fill(password);
  await page.getByRole("button", { name: /Sign in as/ }).click();
  await page.waitForFunction(
    () => Boolean(window.localStorage.getItem("veritas_token"))
  );
}
