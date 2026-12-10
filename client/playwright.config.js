import { defineConfig, devices } from "@playwright/test";

const referenceArtifactsDir =
  process.env.SPIKE_REFERENCE_ARTIFACTS_DIR || ".spike-reference-artifacts";

export default defineConfig({
  testDir: "./e2e/spike-reference",
  outputDir: `${referenceArtifactsDir}/test-output`,
  fullyParallel: false,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  workers: 1,
  reporter: [["list"], ["html", { outputFolder: `${referenceArtifactsDir}/report`, open: "never" }]],
  timeout: 90_000,
  expect: {
    timeout: 10_000,
  },
  use: {
    locale: process.env.SPIKE_REFERENCE_LOCALE || "en-US",
    timezoneId: "UTC",
    colorScheme: "light",
    reducedMotion: "no-preference",
    serviceWorkers: "block",
    trace: "retain-on-failure",
    video: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [
    {
      name: "spike-reference",
      use: {
        ...devices["Desktop Chrome"],
        viewport: { width: 1440, height: 1000 },
        deviceScaleFactor: 1,
      },
    },
  ],
});
