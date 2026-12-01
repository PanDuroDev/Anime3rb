import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";

const artifactDirectory = resolve("artifacts/e2e");

export const config = {
  specs: ["./e2e/critical-journeys.spec.mjs"],
  maxInstances: 1,
  logLevel: "info",
  baseUrl: "http://127.0.0.1:1420",
  capabilities: [{ browserName: "tauri" }],
  services: [
    [
      "@wdio/tauri-service",
      {
        mode: "browser",
        devServerUrl: "http://127.0.0.1:1420",
        devServer: {
          command: "npm run dev -- --mode e2e --host 127.0.0.1",
          timeoutMs: 120_000,
        },
      },
    ],
  ],
  framework: "mocha",
  reporters: ["spec"],
  mochaOpts: {
    ui: "bdd",
    timeout: 90_000,
  },
  waitforTimeout: 20_000,
  afterTest: async function (test, _context, { error }) {
    if (!error) return;

    await mkdir(artifactDirectory, { recursive: true });

    let url = "unavailable";
    let pageSource = "";
    try {
      url = await browser.getUrl();
      pageSource = (await browser.getPageSource()).slice(0, 60_000);
    } catch (diagnosticError) {
      pageSource = "Unable to capture page source: " + String(diagnosticError);
    }

    try {
      await browser.saveScreenshot(resolve(artifactDirectory, "critical-journeys-failure.png"));
    } catch (screenshotError) {
      pageSource += "\nScreenshot capture failed: " + String(screenshotError);
    }

    await writeFile(
      resolve(artifactDirectory, "critical-journeys-failure.json"),
      JSON.stringify(
        {
          test: test.title,
          error: String(error.stack || error),
          url,
          pageSource,
          coverage: "Tauri renderer in Chrome with mocked IPC; no native WebView or device coverage.",
        },
        null,
        2,
      ),
      "utf8",
    );
  },
};
