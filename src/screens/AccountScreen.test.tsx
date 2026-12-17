import { useSyncExternalStore } from "react";
import { webcrypto } from "node:crypto";
import { beforeEach, expect, it, vi } from "vitest";
import AccountScreen from "./AccountScreen";
import { createAccount, createRecoveryCode, getAccountStorage, getCurrentAccountId, resetAccountsForTests, signOut, subscribeAccounts } from "../lib/accounts";
import { setRecoveryStep } from "../components/account/recovery-step";
import { render, screen, userEvent, waitFor, within } from "../test/test-utils";

beforeEach(() => {
  localStorage.clear();
  resetAccountsForTests();
  setRecoveryStep(null);
  vi.stubGlobal("crypto", webcrypto);
});

it("shows the profile picker and routes a chosen profile to sign-in", async () => {
  const account = await createAccount({
    displayName: "Dev Bread",
    email: "dev@example.com",
    password: "picker-pass",
    confirmPassword: "picker-pass",
  });
  signOut();
  const onNavigate = vi.fn();
  render(<AccountScreen page="profiles" onNavigate={onNavigate} />);

  expect(screen.getByRole("heading", { name: "Who's watching?" })).toBeTruthy();
  expect(screen.queryByText(account.email)).toBeNull();
  await userEvent.click(screen.getByRole("button", { name: /Dev Bread/ }));
  expect(onNavigate).toHaveBeenCalledWith("signin", account.id);
});

it("leads with sign-up when the picker has no saved profiles", () => {
  render(<AccountScreen page="profiles" onNavigate={vi.fn()} />);
  expect(screen.getByRole("heading", { name: "Create an account" })).toBeTruthy();
  expect(screen.queryByRole("heading", { name: "Who's watching?" })).toBeNull();
});

it("prefills the sign-in step for a picked profile", async () => {
  const account = await createAccount({
    displayName: "Picker User",
    email: "picker@example.com",
    password: "picker-pass",
    confirmPassword: "picker-pass",
  });
  signOut();
  render(<AccountScreen page="signin" accountId={account.id} onNavigate={vi.fn()} />);

  expect(screen.getByRole("heading", { name: "Sign in as Picker User" })).toBeTruthy();
  expect(document.activeElement).toBe(screen.getByLabelText("Password"));
  expect(screen.queryByLabelText("Email")).toBeNull();
});

it("opens an empty sign-up form while another profile is signed in", async () => {
  await createAccount({
    displayName: "Already Here",
    email: "here@example.com",
    password: "picker-pass",
    confirmPassword: "picker-pass",
  });
  const { rerender } = render(<AccountScreen page="account" onNavigate={vi.fn()} />);
  expect(screen.getByLabelText<HTMLInputElement>("Display name").value).toBe("Already Here");

  rerender(<AccountScreen page="signup" onNavigate={vi.fn()} />);
  expect(screen.getByLabelText<HTMLInputElement>("Display name").value).toBe("");
  expect(screen.getByLabelText<HTMLInputElement>("Email").value).toBe("");
});

it("shows a message inside the settings group it belongs to", async () => {
  await createAccount({
    displayName: "Old Name",
    email: "name@example.com",
    password: "picker-pass",
    confirmPassword: "picker-pass",
  });
  render(<AccountScreen page="account" onNavigate={vi.fn()} />);

  expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
  await userEvent.type(screen.getByLabelText("Display name"), " 2");
  await userEvent.click(screen.getByRole("button", { name: "Save" }));
  expect(within(screen.getByRole("region", { name: "Profile" })).getByRole("status").textContent).toBe("Profile updated.");
  await userEvent.click(screen.getByRole("button", { name: "Use initials" }));
  expect(within(screen.getByRole("region", { name: "Profile picture" })).getByRole("status")).toBeTruthy();
  expect(screen.getAllByRole("status")).toHaveLength(1);
});

it("creates a profile with only a name, and takes the guest's data along", async () => {
  localStorage.setItem("a3:account:guest:music-liked", JSON.stringify([{
    savedAt: 1, item: { kind: "station", station: { id: "s", name: "Radio", url: "https://example.com/radio" } },
  }]));
  const onNavigate = vi.fn();
  render(<AccountScreen page="signup" onNavigate={onNavigate} />);
  expect((await screen.findByRole("switch", { name: /Move Guest's data/ })).getAttribute("aria-checked")).toBe("true");
  expect(screen.getByText(/1 liked song\./)).toBeTruthy();
  await userEvent.type(screen.getByLabelText("Display name"), "Just me");
  await userEvent.click(screen.getByRole("button", { name: "Create account" }));
  await waitFor(() => expect(onNavigate).toHaveBeenCalledWith("home"));
  expect(getAccountStorage().getItem("music-liked")).toContain("Radio");
  expect(localStorage.getItem("a3:account:guest:music-liked")).toBeNull();
});

it("shows the recovery code of a profile made with a password once, then goes home", async () => {
  const onNavigate = vi.fn();
  render(<AccountScreen page="signup" onNavigate={onNavigate} />);
  await userEvent.type(screen.getByLabelText("Display name"), "Locked");
  await userEvent.type(screen.getByLabelText("Password"), "long-password");
  await userEvent.type(screen.getByLabelText("Confirm password"), "long-password");
  await userEvent.click(screen.getByRole("button", { name: "Create account" }));
  await screen.findByRole("heading", { name: "Save your recovery code" });
  expect(screen.getByText(/^(\w{5}-){3}\w{5}$/)).toBeTruthy();
  expect(onNavigate).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole("button", { name: "I saved it" }));
  expect(onNavigate).toHaveBeenCalledWith("home");
});

it("still shows the code when the page is built again for the new profile", async () => {
  function Page() {
    const status = useSyncExternalStore(subscribeAccounts, getCurrentAccountId);
    return <AccountScreen key={status} page="signup" onNavigate={vi.fn()} />;
  }
  render(<Page />);
  await userEvent.type(screen.getByLabelText("Display name"), "Locked");
  await userEvent.type(screen.getByLabelText("Password"), "long-password");
  await userEvent.type(screen.getByLabelText("Confirm password"), "long-password");
  await userEvent.click(screen.getByRole("button", { name: "Create account" }));
  await screen.findByRole("heading", { name: "Save your recovery code" });
});

it("sets a new password with the recovery code", async () => {
  const account = await createAccount({ displayName: "Forgetful", password: "old-password", confirmPassword: "old-password" });
  const code = await createRecoveryCode("old-password");
  signOut();
  render(<AccountScreen page="signin" accountId={account.id} onNavigate={vi.fn()} />);
  await userEvent.click(screen.getByRole("button", { name: "Forgot password?" }));
  await userEvent.type(screen.getByLabelText("Recovery code"), code);
  await userEvent.type(screen.getByLabelText("New password"), "new-password");
  await userEvent.type(screen.getByLabelText("Confirm password"), "new-password");
  await userEvent.click(screen.getByRole("button", { name: "Set new password" }));
  await screen.findByRole("heading", { name: "Save your recovery code" });
  expect(getCurrentAccountId()).toBe(account.id);
});

it("shows Guest in the picker and opens a profile without a password at once", async () => {
  const open = await createAccount({ displayName: "Open" });
  signOut();
  const onNavigate = vi.fn();
  render(<AccountScreen page="profiles" onNavigate={onNavigate} />);
  expect(screen.getByRole("button", { name: "Guest profile, current profile" })).toBeTruthy();
  await userEvent.click(screen.getByRole("button", { name: "Open profile, no password" }));
  await waitFor(() => expect(getCurrentAccountId()).toBe(open.id));
  expect(onNavigate).toHaveBeenCalledWith("home");
  await userEvent.click(screen.getByRole("button", { name: "Guest profile, no password" }));
  expect(getCurrentAccountId()).toBe("guest");
});

it("shows a typed password on request", async () => {
  render(<AccountScreen page="signin" onNavigate={vi.fn()} />);
  const field = screen.getByLabelText<HTMLInputElement>("Password");
  await userEvent.click(screen.getByRole("button", { name: "Show what is typed" }));
  expect(field.type).toBe("text");
});
