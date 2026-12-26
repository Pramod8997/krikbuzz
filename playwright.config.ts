import { defineConfig, devices } from "@playwright/test";

const baseURL = process.env.BASE_URL || "http://127.0.0.1:5173";

function stringEnv(extra: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (typeof value === "string") out[key] = value;
  }
  return { ...out, ...extra };
}

export default defineConfig({
  testDir: "./tests/e2e",
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  timeout: 60_000,
  expect: {
    timeout: 10_000,
  },
  reporter: [["list"], ["html", { open: "never" }]],
  use: {
    baseURL,
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
    trace: "on-first-retry",
    screenshot: "only-on-failure",
  },
  projects: [
    {
      name: "mobile-chromium",
      use: {
        ...devices["Pixel 5"],
        viewport: { width: 390, height: 844 },
        ...(process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {}),
      },
    },
  ],
  webServer: process.env.BASE_URL
    ? undefined
    : [
        {
          command: "node --experimental-strip-types apps/api/src/server.ts",
          url: "http://127.0.0.1:3001/api/health",
          reuseExistingServer: !process.env.CI,
          timeout: 60_000,
          env: stringEnv({
            USE_EMBEDDED_DB: "1",
            PORT: "3001",
            SIMULATOR_INTERVAL_MS: "2500",
            JWT_SECRET: process.env.JWT_SECRET || "e2e-test-jwt-secret-at-least-32-chars",
            ADMIN_SEED_PASSWORD: process.env.ADMIN_SEED_PASSWORD || "Admin@1234",
          }),
        },
        {
          command: "corepack pnpm --filter @krikbuzz/web dev --host 127.0.0.1 --port 5173",
          url: "http://127.0.0.1:5173",
          reuseExistingServer: !process.env.CI,
          timeout: 60_000,
        },
      ],
});
