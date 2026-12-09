import { webcrypto } from "node:crypto";
import { beforeEach, expect, it, vi } from "vitest";
import AccountScreen from "./AccountScreen";
import { createAccount, resetAccountsForTests, signOut } from "../lib/accounts";
import { render, screen, userEvent } from "../test/test-utils";

beforeEach(() => {
  localStorage.clear();
  resetAccountsForTests();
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
  expect(screen.getByText("Signed out")).toBeTruthy();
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
