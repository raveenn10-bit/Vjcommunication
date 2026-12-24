import { defineConfig } from "@playwright/test";
export default defineConfig({ testDir: "tests/e2e", workers: 1, timeout: 60_000, reporter: "line", use: { baseURL: process.env.BASE_URL ?? "http://localhost:8787", viewport: { width: 1440, height: 900 }, serviceWorkers: "block", launchOptions: { executablePath: process.env.CHROME_PATH } },
  webServer: { command: "pnpm dev:api", url: "http://localhost:8787/api/v1/health", reuseExistingServer: true, timeout: 60_000 } });
