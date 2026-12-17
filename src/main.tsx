import React, { lazy, Suspense } from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { installerInfo } from "./lib/installer";
import { IS_MOBILE } from "./lib/platform";
import { installNativeContextMenuGuard } from "./lib/native-context-menu";
import { lockProfileForNewSession, splitSharedProfileData } from "./lib/accounts";
import { replayJournal } from "./lib/write-journal";
import { clearEmptyWindow, showSplash } from "./lib/splash";
import { startTooltips } from "./lib/tooltips";
import "./styles.css";
import { errorText } from "./lib/text";

// A computer never shows the phone's keyboard, and the app itself never shows its setup.
const PhoneKeyboard = lazy(() => import("./components/keyboard/PhoneKeyboard"));
const InstallerScreen = lazy(() => import("./screens/InstallerScreen"));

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
  clearEmptyWindow();
  await waitForE2EHarness();
  installNativeContextMenuGuard();
  startTooltips();
  const installer = installerInfo();
  await replayJournal();
  lockProfileForNewSession();
  splitSharedProfileData();

  const root = document.getElementById("root");
  if (!root) throw new Error("The application root element is missing.");

  const info = await installer;
  const installerMode = info && info.mode !== "app" ? info.mode : null;

  // The installer uses this page too, and the e2e journeys click right away.
  const playSplash = installerMode || import.meta.env.MODE === "e2e" ? null : showSplash();

  ReactDOM.createRoot(root).render(
    <React.StrictMode>
      {installerMode ? <Suspense><InstallerScreen mode={installerMode} /></Suspense> : <App />}
      {IS_MOBILE && <Suspense><PhoneKeyboard /></Suspense>}
    </React.StrictMode>,
  );
  playSplash?.();
}

void start().catch((error: unknown) => {
  const message = errorText(error);
  const root = document.getElementById("root");
  if (root) root.textContent = message;
  console.error("Kurogane failed to start:", error);
});
