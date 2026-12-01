import { beforeEach, expect, it } from "vitest";
import { readAmbientPreference } from "../lib/ambient";
import { readAutoNextPreference } from "../lib/auto-next";
import {
  readAutoSkipEndingPreference,
  readAutoSkipOpeningPreference,
} from "../lib/auto-skip";
import { PREFERENCES_STORAGE_KEY } from "../lib/preferences";
import { render, screen, userEvent } from "../test/test-utils";
import SettingsScreen from "./SettingsScreen";

beforeEach(() => localStorage.clear());

it("shows playback preferences and persists their independent choices across remounts", async () => {
  const user = userEvent.setup();
  const firstRender = render(<SettingsScreen />);

  expect(screen.getByRole("heading", { name: "Settings" })).toBeTruthy();
  expect(screen.getByRole("heading", { name: "Playback" })).toBeTruthy();

  const cinematicLight = screen.getByRole("switch", { name: "Cinematic light" });
  const autoNext = screen.getByRole("switch", { name: "Auto Next" });
  const autoSkipOpening = screen.getByRole("switch", { name: "Auto Skip Opening" });
  const autoSkipEnding = screen.getByRole("switch", { name: "Auto Skip Ending" });

  expect(cinematicLight.getAttribute("aria-checked")).toBe("true");
  expect(autoNext.getAttribute("aria-checked")).toBe("false");
  expect(autoSkipOpening.getAttribute("aria-checked")).toBe("false");
  expect(autoSkipEnding.getAttribute("aria-checked")).toBe("false");

  await user.click(cinematicLight);
  await user.click(autoNext);
  await user.click(autoSkipOpening);
  expect(cinematicLight.getAttribute("aria-checked")).toBe("false");
  expect(autoNext.getAttribute("aria-checked")).toBe("true");
  expect(autoSkipOpening.getAttribute("aria-checked")).toBe("true");
  expect(autoSkipEnding.getAttribute("aria-checked")).toBe("false");
  expect(readAmbientPreference()).toBe(false);
  expect(readAutoNextPreference()).toBe(true);
  expect(readAutoSkipOpeningPreference()).toBe(true);
  expect(readAutoSkipEndingPreference()).toBe(false);
  expect(localStorage.getItem(PREFERENCES_STORAGE_KEY)).not.toBeNull();

  firstRender.unmount();
  render(<SettingsScreen />);
  expect(screen.getByRole("switch", { name: "Cinematic light" }).getAttribute("aria-checked")).toBe("false");
  expect(screen.getByRole("switch", { name: "Auto Next" }).getAttribute("aria-checked")).toBe("true");
  expect(screen.getByRole("switch", { name: "Auto Skip Opening" }).getAttribute("aria-checked")).toBe("true");
  expect(screen.getByRole("switch", { name: "Auto Skip Ending" }).getAttribute("aria-checked")).toBe("false");
});
