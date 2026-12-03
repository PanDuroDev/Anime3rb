import { expect, it, vi } from "vitest";
import { findUpdate } from "../lib/update";
import { render, screen, userEvent, waitFor } from "../test/test-utils";
import UpdateBanner from "./UpdateBanner";

vi.mock("../lib/update", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/update")>()),
  findUpdate: vi.fn(),
}));

const mockFindUpdate = vi.mocked(findUpdate);

it("shows an update-check error and recovers when Retry succeeds", async () => {
  mockFindUpdate
    .mockRejectedValueOnce(new Error("Network unavailable"))
    .mockResolvedValueOnce(null);

  render(<UpdateBanner />);

  expect(await screen.findByText("Update check failed")).toBeTruthy();

  await userEvent.setup().click(screen.getByRole("button", { name: "Retry" }));

  await waitFor(() => {
    expect(screen.queryByText("Update check failed")).toBeNull();
  });
  expect(mockFindUpdate).toHaveBeenCalledTimes(2);
});


it("blocks installation after update signature verification fails", async () => {
  const install = vi.fn().mockRejectedValue(new Error("Signature verification failed"));
  mockFindUpdate.mockResolvedValue({
    version: "0.4.4",
    currentVersion: "0.4.3",
    install,
  });

  render(<UpdateBanner />);
  const installButton = await screen.findByRole("button", { name: "Update now" });
  expect(screen.getByRole("status").hasAttribute("aria-busy")).toBe(false);
  await userEvent.setup().click(installButton);

  const blockedButton = await screen.findByRole("button", { name: "Blocked" });
  expect(blockedButton.hasAttribute("disabled")).toBe(true);
  expect(await screen.findByText(/Installation was blocked for security/)).toBeTruthy();
  expect(install).toHaveBeenCalledTimes(1);
});
