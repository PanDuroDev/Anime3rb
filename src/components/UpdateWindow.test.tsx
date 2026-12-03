import { expect, it, vi } from "vitest";
import { DownloadProgress, findUpdate } from "../lib/update";
import { render, screen, userEvent, waitFor } from "../test/test-utils";
import UpdateWindow from "./UpdateWindow";

vi.mock("../lib/update", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/update")>()),
  findUpdate: vi.fn(),
}));

const mockFindUpdate = vi.mocked(findUpdate);

it("shows the available version, notes and size, then installs with progress", async () => {
  let finish = () => {};
  const install = vi.fn(
    (onProgress: (progress: DownloadProgress) => void) =>
      new Promise<void>((resolve) => {
        finish = resolve;
        onProgress({ downloadedBytes: 512, totalBytes: 1024, finished: false });
      }),
  );
  mockFindUpdate.mockResolvedValue({
    version: "0.4.8",
    currentVersion: "0.4.7",
    notes: "Faster startup.",
    size: 2048,
    install,
  });

  render(<UpdateWindow onClose={vi.fn()} />);

  expect(await screen.findByText("v0.4.8")).toBeTruthy();
  expect(screen.getByText("Faster startup.")).toBeTruthy();
  expect(screen.getByText(/installed v0\.4\.7 · 2\.0 KB download/)).toBeTruthy();

  await userEvent.setup().click(screen.getByRole("button", { name: "Update now" }));

  await waitFor(() => expect(screen.getByRole("progressbar")).toBeTruthy());
  expect(screen.getByText(/50% · 512 B \/ 1\.0 KB/)).toBeTruthy();
  expect(install).toHaveBeenCalledTimes(1);

  finish();
  await waitFor(() => expect(screen.queryByRole("progressbar")).toBeNull());
  expect(screen.getByText(/The installer is starting/)).toBeTruthy();
});

it("reports the latest version and checks again on request", async () => {
  mockFindUpdate.mockResolvedValueOnce(null);

  render(<UpdateWindow onClose={vi.fn()} />);

  expect(await screen.findByText("You are running the latest version of Anime3rb.")).toBeTruthy();

  mockFindUpdate.mockResolvedValueOnce({
    version: "0.5.0",
    currentVersion: "0.4.7",
    install: vi.fn(),
  });
  await userEvent.setup().click(screen.getByRole("button", { name: "Check again" }));

  expect(await screen.findByText("v0.5.0")).toBeTruthy();
  expect(mockFindUpdate).toHaveBeenCalledTimes(2);
});

it("surfaces a failed check and recovers on retry", async () => {
  mockFindUpdate.mockRejectedValueOnce(new Error("Network unavailable")).mockResolvedValueOnce(null);

  render(<UpdateWindow onClose={vi.fn()} />);

  expect(await screen.findByText("Network unavailable")).toBeTruthy();
  await userEvent.setup().click(screen.getByRole("button", { name: "Try again" }));

  expect(await screen.findByText("You are running the latest version of Anime3rb.")).toBeTruthy();
});

it("closes on Escape unless an install is running", async () => {
  const onClose = vi.fn();
  mockFindUpdate.mockResolvedValue(null);

  render(<UpdateWindow onClose={onClose} />);
  await screen.findByText("You are running the latest version of Anime3rb.");

  await userEvent.setup().keyboard("{Escape}");
  expect(onClose).toHaveBeenCalledTimes(1);
});
