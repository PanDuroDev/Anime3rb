import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { applyDocumentLocale, currentLocale } from "./lib/i18n";
import "./styles.css";

async function waitForE2EHarness(): Promise<void> {
  if (import.meta.env.MODE !== "e2e") return;

  const deadline = Date.now() + 30_000;
  const harnessWindow = window as Window & { __ANIME3RB_E2E_READY__?: boolean };

  while (
    !("__wdio_mocks__" in window) ||
    harnessWindow.__ANIME3RB_E2E_READY__ !== true
  ) {
    if (Date.now() >= deadline) {
      throw new Error("The WebdriverIO Tauri browser-mode harness did not become ready.");
    }
    await new Promise<void>((resolve) => window.setTimeout(resolve, 20));
  }
}

async function start(): Promise<void> {
  await waitForE2EHarness();

  const root = document.getElementById("root");
  if (!root) throw new Error("The application root element is missing.");

  applyDocumentLocale(currentLocale());

  ReactDOM.createRoot(root).render(
    <React.StrictMode>
      <App />
    </React.StrictMode>,
  );
}

void start().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  const root = document.getElementById("root");
  if (root) root.textContent = message;
  console.error("Anime3rb failed to start:", error);
});
