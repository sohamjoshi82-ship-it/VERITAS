import { request } from "@playwright/test";

const API_URL = process.env.E2E_API_URL ?? "http://localhost:8000";
const ADMIN_EMAIL = "admin@university.edu";
const ADMIN_PASSWORD = "Admin@12345";

/**
 * Seeds the demo environment once before the suite runs. The seed endpoint is
 * idempotent, so repeated runs never create duplicates.
 */
export default async function globalSetup(): Promise<void> {
  const ctx = await request.newContext({ baseURL: API_URL, timeout: 15_000 });
  try {
    const login = await ctx.post("/auth/login", {
      data: { email: ADMIN_EMAIL, password: ADMIN_PASSWORD },
    });
    if (!login.ok()) {
      throw new Error(
        `E2E globalSetup: admin login failed (${login.status()}). Is the API reachable at ${API_URL}?`
      );
    }
    const { access_token } = (await login.json()) as { access_token: string };

    const seed = await ctx.post("/demo/seed", {
      headers: { Authorization: `Bearer ${access_token}` },
    });
    if (!seed.ok()) {
      throw new Error(
        `E2E globalSetup: demo seed failed (${seed.status()}): ${await seed.text()}`
      );
    }
  } finally {
    await ctx.dispose();
  }
}
