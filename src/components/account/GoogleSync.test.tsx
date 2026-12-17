import { webcrypto } from "node:crypto";
import { beforeEach, expect, it, vi } from "vitest";

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

import { createAccount, getAccountStorage, GOOGLE_SYNC_KEY, resetAccountsForTests } from "../../lib/accounts";
import { render, screen, userEvent, waitFor } from "../../test/test-utils";
import { GoogleSignUp, GoogleSyncSection } from "./GoogleSync";

const PERSON = { displayName: "Dev", emailAddress: "me@example.com" };
let connect: () => Promise<unknown>;

beforeEach(async () => {
  localStorage.clear();
  resetAccountsForTests();
  vi.stubGlobal("crypto", webcrypto);
  connect = async () => PERSON;
  invoke.mockReset().mockImplementation(async (command: string) => {
    if (command === "google_available") return true;
    if (command === "google_connect") return connect();
    if (command === "google_sync_read") return { file: null, revision: null, contents: null };
    if (command === "google_sync_write") return "1";
    return null;
  });
});

it("connects, syncs, and asks before deleting the copy", async () => {
  await createAccount({ displayName: "Me" });
  render(<GoogleSyncSection />);
  await userEvent.click(await screen.findByRole("button", { name: "Connect" }));
  expect(await screen.findByText(/^Last synced today at/)).toBeTruthy();
  expect(screen.getByText("me@example.com")).toBeTruthy();

  await userEvent.click(screen.getByRole("button", { name: "Delete…" }));
  expect(invoke).not.toHaveBeenCalledWith("google_sync_delete", expect.anything());
  await userEvent.click(screen.getByRole("button", { name: "Delete copy" }));
  expect(await screen.findByRole("button", { name: "Connect" })).toBeTruthy();
  expect(invoke).toHaveBeenCalledWith("google_sync_delete", expect.anything());
});

it("sends Google a challenge made from a secret it keeps, and can be cancelled while waiting", async () => {
  await createAccount({ displayName: "Me" });
  let refuse: (reason: string) => void = () => undefined;
  connect = () => new Promise((_, reject) => { refuse = reject; });
  render(<GoogleSyncSection />);
  await userEvent.click(await screen.findByRole("button", { name: "Connect" }));
  await waitFor(() => expect(invoke).toHaveBeenCalledWith("google_connect", expect.anything()));
  const { verifier, challenge, state } = invoke.mock.calls.find(([command]) => command === "google_connect")![1];
  const digest = await webcrypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  expect(challenge).toBe(btoa(String.fromCharCode(...new Uint8Array(digest))).replace(/\+/g, "-").replace(/\//g, "_").replace("=", ""));
  expect(verifier).toHaveLength(64);
  expect(state).toHaveLength(32);

  await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(invoke).toHaveBeenCalledWith("google_connect_cancel");
  refuse("google:cancelled");
  expect(await screen.findByRole("button", { name: "Connect" })).toBeTruthy();
  expect(screen.queryByRole("alert")).toBeNull();
  expect(getAccountStorage().getItem(GOOGLE_SYNC_KEY)).toBeNull();
});

it("asks for a new sign-in when Google ended the old one", async () => {
  await createAccount({ displayName: "Me" });
  getAccountStorage().setItem(GOOGLE_SYNC_KEY, JSON.stringify({ email: "me@example.com", name: "Dev", revision: null, syncedAt: 1, known: {}, stopped: "reconnect" }));
  render(<GoogleSyncSection />);
  expect(await screen.findByRole("button", { name: "Connect again" })).toBeTruthy();
  expect(screen.getByText("Google needs you to connect again.")).toBeTruthy();
});

it("offers nothing in a build that cannot sign in", async () => {
  vi.resetModules();
  invoke.mockImplementation(async () => false);
  const fresh = await import("./GoogleSync");
  const { container } = render(<><fresh.GoogleSyncSection /><fresh.GoogleSignUp onDone={vi.fn()} /></>);
  await waitFor(() => expect(invoke).toHaveBeenCalledWith("google_available"));
  expect(container.textContent).toBe("");
});

it("makes a profile from Google", async () => {
  const onDone = vi.fn();
  render(<GoogleSignUp onDone={onDone} />);
  await userEvent.click(await screen.findByRole("button", { name: "Continue with Google" }));
  await waitFor(() => expect(onDone).toHaveBeenCalled());
});
