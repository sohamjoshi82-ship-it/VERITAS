import { test, expect } from "@playwright/test";
import { DEMO, signIn } from "./helpers";

const VIEWPORTS = [
  { name: "desktop-1440", width: 1440, height: 900 },
  { name: "laptop-1280", width: 1280, height: 800 },
  { name: "tablet-768", width: 768, height: 1024 },
  { name: "mobile-375", width: 375, height: 812 },
];

for (const vp of VIEWPORTS) {
  test.describe(`Responsive layout @ ${vp.name}`, () => {
    test.use({ viewport: { width: vp.width, height: vp.height } });

    test("sign-in page renders without horizontal overflow", async ({ page }) => {
      await page.goto("/");
      await expect(
        page.getByRole("heading", { name: "Sign in to your workspace" })
      ).toBeVisible();
      const overflow = await page.evaluate(
        () =>
          document.documentElement.scrollWidth - document.documentElement.clientWidth
      );
      expect(overflow).toBeLessThanOrEqual(1);
    });

    test("workspace navigation adapts between sidebar and drawer", async ({ page }) => {
      await signIn(page, DEMO.student.email, DEMO.student.password);
      await expect(page).toHaveURL(/\/student$/);

      if (vp.width >= 1024) {
        await expect(
          page.getByRole("navigation", { name: "Student navigation" }).first()
        ).toBeVisible();
        await expect(page.getByRole("button", { name: "Open menu" })).toBeHidden();
      } else {
        const menu = page.getByRole("button", { name: "Open menu" });
        await expect(menu).toBeVisible();
        await menu.click();
        await expect(
          page.getByRole("navigation", { name: "Student navigation" }).last()
        ).toBeVisible();
      }
    });
  });
}
