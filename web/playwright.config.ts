import { defineConfig } from "@playwright/test";

// Uses the locally installed Google Chrome (channel "chrome"), so no browser download is needed.
export default defineConfig({
  testDir: "e2e",
  timeout: 150_000,
  expect: { timeout: 20_000 },
  fullyParallel: false,
  workers: 2,
  reporter: [["list"]],
  use: { baseURL: "http://localhost:5199", channel: "chrome", screenshot: "only-on-failure" },
  webServer: { command: "npx vite --port 5199 --strictPort", url: "http://localhost:5199", reuseExistingServer: true },
  projects: [
    { name: "desktop-1470", use: { viewport: { width: 1470, height: 900 } } },
    { name: "phone-390", use: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } },
  ],
});
