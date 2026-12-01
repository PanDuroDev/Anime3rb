import { beforeEach, expect, it } from "vitest";
import { readAmbientPreference } from "../lib/ambient";
import { readAutoNextPreference } from "../lib/auto-next";
import { PREFERENCES_STORAGE_KEY } from "../lib/preferences";
import { render, screen, userEvent } from "../test/test-utils";
import SettingsScreen from "./SettingsScreen";

beforeEach(() => localStorage.clear());

it("shows both playback settings and persists their choices across remounts", async () => {
  const user = userEvent.setup();
  const firstRender = render(<SettingsScreen />);

  expect(screen.getByRole("heading", { name: "Settings" })).toBeTruthy();
  expect(screen.getByRole("heading", { name: "Playback" })).toBeTruthy();

  const cinematicLight = screen.getByRole("switch", { name: "Cinematic light" });
  const autoNext = screen.getByRole("switch", { name: "Auto Next" });
  expect(cinematicLight.getAttribute("aria-checked")).toBe("true");
  expect(autoNext.getAttribute("aria-checked")).toBe("false");

  await user.click(cinematicLight);
  await user.click(autoNext);
  expect(cinematicLight.getAttribute("aria-checked")).toBe("false");
  expect(autoNext.getAttribute("aria-checked")).toBe("true");
  expect(readAmbientPreference()).toBe(false);
  expect(readAutoNextPreference()).toBe(true);
  expect(localStorage.getItem(PREFERENCES_STORAGE_KEY)).not.toBeNull();

  firstRender.unmount();
  render(<SettingsScreen />);
  expect(screen.getByRole("switch", { name: "Cinematic light" }).getAttribute("aria-checked")).toBe("false");
  expect(screen.getByRole("switch", { name: "Auto Next" }).getAttribute("aria-checked")).toBe("true");
});
