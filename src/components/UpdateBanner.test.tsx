import { expect, it, vi } from "vitest";
import { findUpdate } from "../lib/update";
import { render, screen, userEvent, waitFor } from "../test/test-utils";
import UpdateBanner from "./UpdateBanner";

vi.mock("../lib/update", () => ({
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
