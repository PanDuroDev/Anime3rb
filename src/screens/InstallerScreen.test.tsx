import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { invoke, isTauri } from "@tauri-apps/api/core";
import InstallerScreen from "./InstallerScreen";

vi.mock("@tauri-apps/plugin-dialog", () => ({
  open: vi.fn().mockResolvedValue("D:\\Apps\\Kurogane"),
}));

const info = {
  mode: "setup",
  version: "0.5.6",
  defaultDir: "C:\\Users\\test\\AppData\\Local\\Kurogane",
  installedDir: null,
  payloadDir: null,
  silent: false,
};

describe("InstallerScreen", () => {
  beforeEach(() => {
    vi.mocked(isTauri).mockReturnValue(true);
    vi.mocked(invoke).mockImplementation(async (command: string) => {
      if (command === "installer_info") return info;
      return undefined;
    });
  });

  it("installs into the shown folder with the chosen options", async () => {
    const user = userEvent.setup();
    render(<InstallerScreen mode="setup" />);

    const input = await screen.findByLabelText("Install folder");
    await waitFor(() => expect((input as HTMLInputElement).value).toBe(info.defaultDir));
    await user.click(screen.getByRole("button", { name: "Install" }));

    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith("installer_install", {
        options: {
          dir: info.defaultDir,
          desktopShortcut: true,
          launch: true,
        },
      }),
    );
    await screen.findByText("Kurogane is installed.");
  });

  it("asks before deleting watch data when uninstalling", async () => {
    vi.mocked(invoke).mockImplementation(async (command: string) => {
      if (command === "installer_info") return { ...info, mode: "uninstall" };
      return undefined;
    });
    const user = userEvent.setup();
    render(<InstallerScreen mode="uninstall" />);

    await user.click(await screen.findByLabelText("Also delete watch history and settings"));
    // Uninstalling is destructive, so its main action is styled as such.
    expect(screen.getByRole("button", { name: "Remove Kurogane" }).classList.contains("is-destructive")).toBe(true);
    await user.click(screen.getByRole("button", { name: "Remove Kurogane" }));

    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith("installer_uninstall", { removeData: true }),
    );
    await screen.findByText("Kurogane was removed.");
  });
});
