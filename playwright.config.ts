import { defineConfig, devices } from "@playwright/test";

// End-to-end tests run against the production builds (`pnpm build` first):
// the public site with demo content and the dashboard's sign-in screen. Both
// are served by scripts/serve-static.mjs, which behaves like Cloudflare Pages.
// PLAYWRIGHT_CHROMIUM_PATH lets a machine use an already installed Chromium.
const executablePath = process.env.PLAYWRIGHT_CHROMIUM_PATH || undefined;

export default defineConfig({
  testDir: "tests/e2e",
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["github"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: "http://127.0.0.1:4321",
    trace: "off",
    launchOptions: { executablePath },
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"], launchOptions: { executablePath } } }],
  webServer: [
    {
      command: "node scripts/serve-static.mjs apps/public/dist 4321",
      url: "http://127.0.0.1:4321/",
      reuseExistingServer: !process.env.CI,
      timeout: 60_000,
    },
    {
      command: "node scripts/serve-static.mjs apps/admin/dist 4173 --spa",
      url: "http://127.0.0.1:4173/",
      reuseExistingServer: !process.env.CI,
      timeout: 60_000,
    },
  ],
});
