import { beforeEach, expect, it } from "vitest";
import { readAutoNextPreference } from "../lib/auto-next";
import { render, screen, userEvent } from "../test/test-utils";
import SettingsScreen from "./SettingsScreen";

beforeEach(() => {
  localStorage.clear();
});

it("shows Auto Next disabled by default", () => {
  render(<SettingsScreen />);
  expect(screen.getByRole("heading", { name: "Settings" })).toBeTruthy();
  expect(screen.getByRole("switch", { name: "Auto Next" }).getAttribute("aria-checked")).toBe("false");
  expect(readAutoNextPreference()).toBe(false);
});

it("persists changes and restores the selected value on remount", async () => {
  const user = userEvent.setup();
  const firstRender = render(<SettingsScreen />);
  const toggle = screen.getByRole("switch", { name: "Auto Next" });

  await user.click(toggle);
  expect(toggle.getAttribute("aria-checked")).toBe("true");
  expect(readAutoNextPreference()).toBe(true);
  firstRender.unmount();

  render(<SettingsScreen />);
  expect(screen.getByRole("switch", { name: "Auto Next" }).getAttribute("aria-checked")).toBe("true");
  await user.click(screen.getByRole("switch", { name: "Auto Next" }));
  expect(readAutoNextPreference()).toBe(false);
});
