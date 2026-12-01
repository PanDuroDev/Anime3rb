import { beforeEach, expect, it } from "vitest";
import { readAmbientPreference } from "../lib/ambient";
import { PREFERENCES_STORAGE_KEY } from "../lib/preferences";
import { render, screen, userEvent } from "../test/test-utils";
import SettingsScreen from "./SettingsScreen";

beforeEach(() => localStorage.clear());

it("shows the implemented playback setting and persists changes across remounts", async () => {
  const user = userEvent.setup();
  const firstRender = render(<SettingsScreen />);

  expect(screen.getByRole("heading", { name: "Settings" })).toBeTruthy();
  expect(screen.getByRole("heading", { name: "Playback" })).toBeTruthy();

  const toggle = screen.getByRole("switch", { name: "Cinematic light" });
  expect(toggle.getAttribute("aria-checked")).toBe("true");
  await user.click(toggle);
  expect(toggle.getAttribute("aria-checked")).toBe("false");
  expect(readAmbientPreference()).toBe(false);
  expect(localStorage.getItem(PREFERENCES_STORAGE_KEY)).not.toBeNull();

  firstRender.unmount();
  render(<SettingsScreen />);
  expect(screen.getByRole("switch", { name: "Cinematic light" }).getAttribute("aria-checked")).toBe("false");
});
