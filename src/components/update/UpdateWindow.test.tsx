import { beforeEach, expect, it, vi } from "vitest";
import { type DownloadProgress, findUpdate } from "../../lib/update";
import { resetUpdateCenter } from "../../lib/update-center";
import { act, render, screen, userEvent, waitFor } from "../../test/test-utils";
import UpdateBanner from "./UpdateBanner";
import UpdateWindow from "./UpdateWindow";

vi.mock("../../lib/update", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../lib/update")>()),
  findUpdate: vi.fn(),
}));

const mockFindUpdate = vi.mocked(findUpdate);

beforeEach(() => {
  localStorage.clear();
  resetUpdateCenter();
});

it("shows the available version, notes and size, then installs with progress", async () => {
  let finish = () => {};
  const install = vi.fn(() => new Promise<void>(() => {}));
  mockFindUpdate.mockResolvedValue({
    version: "0.4.8",
    currentVersion: "0.4.7",
    notes: "- **Faster** startup.",
    size: 2048,
    download: (onProgress: (progress: DownloadProgress) => void) =>
      new Promise<void>((resolve) => {
        finish = resolve;
        onProgress({ downloadedBytes: 512, totalBytes: 1024, finished: false });
      }),
    install,
  });

  render(<UpdateWindow onClose={vi.fn()} />);

  expect(await screen.findByRole("heading", { name: "Version 0.4.8 is available" })).toBeTruthy();
  expect(screen.getByRole("region", { name: "What's new" }).textContent).toBe("Faster startup.");
  expect(screen.getByText("You have 0.4.7 · 2.0 KB")).toBeTruthy();

  await userEvent.setup().click(screen.getByRole("button", { name: "Update now" }));

  expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("50");
  expect(screen.getByText("512 B of 1.0 KB")).toBeTruthy();
  expect(install).not.toHaveBeenCalled();

  await act(async () => { finish(); });
  expect(screen.getByRole("heading", { name: "Installing 0.4.8" })).toBeTruthy();
  expect(install).toHaveBeenCalledTimes(1);
});

it("hands a download over to the corner panel when the window closes", async () => {
  mockFindUpdate.mockResolvedValue({
    version: "0.4.8",
    currentVersion: "0.4.7",
    download: () => new Promise<void>(() => {}),
    install: vi.fn(),
  });
  const view = (open: boolean) => <><UpdateBanner />{open && <UpdateWindow onClose={vi.fn()} />}</>;
  const { rerender } = render(view(true));
  await screen.findByText("You have 0.4.7");
  expect(screen.getAllByRole("heading")).toHaveLength(1);
  await userEvent.setup().click(screen.getByRole("button", { name: "Update now" }));
  rerender(view(false));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.getByRole("heading", { name: "Downloading 0.4.8" })).toBeTruthy();
});

it("reports the latest version and checks again on request", async () => {
  mockFindUpdate.mockResolvedValueOnce(null);
  render(<UpdateWindow onClose={vi.fn()} />);
  expect(await screen.findByText("You're up to date")).toBeTruthy();

  mockFindUpdate.mockResolvedValueOnce({ version: "0.5.0", currentVersion: "0.4.7", install: vi.fn() });
  await userEvent.setup().click(screen.getByRole("button", { name: "Check again" }));
  expect(await screen.findByRole("heading", { name: "Version 0.5.0 is available" })).toBeTruthy();
  expect(mockFindUpdate).toHaveBeenCalledTimes(2);
});

it("surfaces a failed check and recovers on retry", async () => {
  mockFindUpdate.mockRejectedValueOnce(new Error("HTTP 403")).mockResolvedValueOnce(null);
  render(<UpdateWindow onClose={vi.fn()} />);
  expect(await screen.findByText("GitHub is limiting requests from this network. Try again later.")).toBeTruthy();
  await userEvent.setup().click(screen.getByRole("button", { name: "Try again" }));
  expect(await screen.findByText("You're up to date")).toBeTruthy();
});

it("opens an external file in the browser and says what comes next", async () => {
  const install = vi.fn().mockResolvedValue(undefined);
  mockFindUpdate.mockResolvedValue({ version: "0.5.0", currentVersion: "0.4.7", external: true, install });
  render(<UpdateWindow onClose={vi.fn()} />);
  await userEvent.setup().click(await screen.findByRole("button", { name: "Download" }));
  await waitFor(() => expect(screen.getByText(/The APK opened in your browser/)).toBeTruthy());
  expect(install).toHaveBeenCalledTimes(1);
});

it("closes on Escape", async () => {
  const onClose = vi.fn();
  mockFindUpdate.mockResolvedValue(null);
  render(<UpdateWindow onClose={onClose} />);
  await screen.findByText("You're up to date");
  await userEvent.setup().keyboard("{Escape}");
  expect(onClose).toHaveBeenCalledTimes(1);
});
