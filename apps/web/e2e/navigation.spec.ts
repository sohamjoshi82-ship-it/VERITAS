import { test, expect } from "@playwright/test";
import { DEMO, signIn } from "./helpers";

const STUDENT_NAV = [
  "Overview",
  "Submit Code",
  "Performance",
  "History",
  "Portfolio",
  "Account",
];

const FACULTY_NAV = [
  "Overview",
  "Manage Assessments",
  "Create Assessment",
  "Student Submissions",
  "Analytics",
  "Compare Students",
  "Question Bank",
  "Students",
  "System Status",
  "Account",
];

test.describe("Role-based navigation", () => {
  test("student navigation exposes only the student destinations", async ({ page }) => {
    await signIn(page, DEMO.student.email, DEMO.student.password);
    const nav = page.getByRole("navigation", { name: "Student navigation" });
    for (const label of STUDENT_NAV) {
      await expect(nav.getByRole("link", { name: label, exact: true })).toBeVisible();
    }
    await expect(page.getByRole("navigation", { name: "Faculty navigation" })).toHaveCount(0);
  });

  test("faculty navigation exposes only the faculty destinations", async ({ page }) => {
    await signIn(page, DEMO.faculty.email, DEMO.faculty.password);
    const nav = page.getByRole("navigation", { name: "Faculty navigation" });
    for (const label of FACULTY_NAV) {
      await expect(nav.getByRole("link", { name: label, exact: true })).toBeVisible();
    }
    await expect(page.getByRole("navigation", { name: "Student navigation" })).toHaveCount(0);
  });

  test("student is redirected away from faculty routes", async ({ page }) => {
    await signIn(page, DEMO.student.email, DEMO.student.password);
    await page.goto("/faculty");
    await expect(page).toHaveURL(/\/student$/);
  });

  test("faculty is redirected away from student routes", async ({ page }) => {
    await signIn(page, DEMO.faculty.email, DEMO.faculty.password);
    await page.goto("/student");
    await expect(page).toHaveURL(/\/faculty$/);
  });

  test("every faculty nav link resolves to a real page (no dead buttons)", async ({ page }) => {
    await signIn(page, DEMO.faculty.email, DEMO.faculty.password);
    const nav = page.getByRole("navigation", { name: "Faculty navigation" });
    const targets: [string, RegExp][] = [
      ["Manage Assessments", /\/faculty\/assessments$/],
      ["Create Assessment", /\/faculty\/assessments\/new$/],
      ["Analytics", /\/faculty\/analytics$/],
      ["Compare Students", /\/faculty\/compare$/],
      ["Question Bank", /\/faculty\/questions$/],
      ["Students", /\/faculty\/students$/],
      ["System Status", /\/status$/],
      ["Account", /\/account$/],
    ];
    for (const [label, url] of targets) {
      await nav.getByRole("link", { name: label, exact: true }).click();
      await expect(page).toHaveURL(url);
    }
  });

  test("every student nav link resolves to a real page (no dead buttons)", async ({ page }) => {
    await signIn(page, DEMO.student.email, DEMO.student.password);
    const nav = page.getByRole("navigation", { name: "Student navigation" });
    const targets: [string, RegExp][] = [
      ["Submit Code", /\/student\/submit$/],
      ["Performance", /\/student\/performance$/],
      ["History", /\/student\/history$/],
      ["Portfolio", /\/student\/portfolio$/],
      ["Account", /\/account$/],
    ];
    for (const [label, url] of targets) {
      await nav.getByRole("link", { name: label, exact: true }).click();
      await expect(page).toHaveURL(url);
    }
  });
});
