import { defineConfig } from "@playwright/test";
const baseURL = `http://127.0.0.1:${process.env.PORT ?? "4173"}`;
export default defineConfig({
  testDir: "./e2e",
  timeout: 60000,
  use: {
    baseURL,
    channel: process.env.BROWSER_CHANNEL ?? "chrome",
    reducedMotion: "reduce",
    viewport: { width: 1440, height: 900 },
  },
  webServer: {
    command: "bun run start",
    url: `${baseURL}/api/catalog`,
    reuseExistingServer: true,
  },
});
