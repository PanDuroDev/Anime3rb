import { beforeEach, expect, it, vi } from "vitest";
import { findUpdate, type PendingUpdate } from "../../lib/update";
import { resetUpdateCenter } from "../../lib/update-center";
import { act, render, screen, userEvent, waitFor } from "../../test/test-utils";
import UpdateBanner from "./UpdateBanner";

vi.mock("../../lib/update", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../lib/update")>()),
  findUpdate: vi.fn(),
}));

const mockFindUpdate = vi.mocked(findUpdate);
const offer = (extra: Partial<PendingUpdate> = {}): PendingUpdate => ({
  version: "0.4.4",
  currentVersion: "0.4.3",
  download: vi.fn().mockResolvedValue(undefined),
  install: vi.fn().mockResolvedValue(undefined),
  ...extra,
});
const click = (name: string) => userEvent.setup().click(screen.getByRole("button", { name }));

beforeEach(() => {
  localStorage.clear();
  resetUpdateCenter();
});

it("stays silent when the background check fails and tries again once online", async () => {
  mockFindUpdate.mockRejectedValueOnce(new Error("Failed to fetch")).mockResolvedValueOnce(offer());
  const { container } = render(<UpdateBanner />);
  await act(async () => { await Promise.resolve(); });
  expect(container.innerHTML).toBe("");

  act(() => { window.dispatchEvent(new Event("online")); });
  expect(await screen.findByRole("heading", { name: "Version 0.4.4 is available" })).toBeTruthy();
});

it("downloads and then installs while the panel is on screen", async () => {
  const update = offer();
  mockFindUpdate.mockResolvedValue(update);
  render(<UpdateBanner />);
  await screen.findByText("You have 0.4.3");
  await click("Update now");
  await waitFor(() => expect(update.install).toHaveBeenCalledTimes(1));
  expect(update.download).toHaveBeenCalledTimes(1);
});

it("waits for a restart when the download ends during a video", async () => {
  let finish = () => {};
  const update = offer({ download: () => new Promise<void>((resolve) => { finish = resolve; }) });
  mockFindUpdate.mockResolvedValue(update);
  const { rerender } = render(<UpdateBanner />);
  await screen.findByText("You have 0.4.3");
  await click("Update now");

  rerender(<UpdateBanner paused />);
  expect(screen.queryByRole("heading")).toBeNull();
  await act(async () => { finish(); });
  expect(update.install).not.toHaveBeenCalled();

  rerender(<UpdateBanner />);
  expect(screen.getByRole("heading", { name: "Version 0.4.4 is ready to install" })).toBeTruthy();
  await click("Restart now");
  expect(update.install).toHaveBeenCalledTimes(1);
});

it("remembers Later for this version, but offers a newer one", async () => {
  mockFindUpdate.mockResolvedValue(offer());
  const first = render(<UpdateBanner />);
  await screen.findByText("You have 0.4.3");
  await click("Later");
  expect(screen.queryByRole("heading")).toBeNull();
  first.unmount();

  resetUpdateCenter(); // A new start of the app.
  const second = render(<UpdateBanner />);
  await act(async () => { await Promise.resolve(); });
  expect(screen.queryByRole("heading")).toBeNull();
  second.unmount();

  resetUpdateCenter();
  mockFindUpdate.mockResolvedValue(offer({ version: "0.4.5" }));
  render(<UpdateBanner />);
  expect(await screen.findByRole("heading", { name: "Version 0.4.5 is available" })).toBeTruthy();
});

it("offers another try after a failed download", async () => {
  const download = vi.fn().mockRejectedValueOnce(new Error("error sending request for url")).mockResolvedValue(undefined);
  mockFindUpdate.mockResolvedValue(offer({ download }));
  render(<UpdateBanner />);
  await screen.findByText("You have 0.4.3");
  await click("Update now");
  expect(await screen.findByText("Couldn't reach GitHub. Check your connection and try again.")).toBeTruthy();
  await click("Try again");
  expect(download).toHaveBeenCalledTimes(2);
});

it("blocks installation after update signature verification fails", async () => {
  const update = offer({ download: vi.fn().mockRejectedValue(new Error("The signature verification failed")) });
  mockFindUpdate.mockResolvedValue(update);
  render(<UpdateBanner />);
  await screen.findByText("You have 0.4.3");
  await click("Update now");
  expect(await screen.findByRole("heading", { name: "Version 0.4.4 can't be installed" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: /try again|update now|restart/i })).toBeNull();
  expect(update.install).not.toHaveBeenCalled();
});
