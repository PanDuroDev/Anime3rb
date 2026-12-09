import { webcrypto } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  ACCOUNTS_STORAGE_KEY,
  AccountsCorruptError,
  createAccount,
  deleteCurrentAccount,
  getAccountStorage,
  getAccountsStatus,
  getCurrentAccountId,
  hashPassword,
  initializeAccounts,
  createInitialAvatar,
  isAllowedAvatarDataUrl,
  repairCorruptAccounts,
  normalizeEmail,
  resetAccountsForTests,
  signIn,
  signOut,
  validateEmail,
  validatePassword,
  verifyPassword,
} from "./accounts";

beforeEach(() => {
  localStorage.clear();
  resetAccountsForTests();
  vi.stubGlobal("crypto", webcrypto);
});

describe("local account credentials", () => {
  it("generates deterministic initials and accepts only small raster avatar data URLs", () => {
    expect(createInitialAvatar("Dev Bread", "dev@example.com")).toEqual(createInitialAvatar("Dev Bread", "dev@example.com"));
    expect(createInitialAvatar("Dev Bread").initials).toBe("DB");
    expect(isAllowedAvatarDataUrl("data:image/png;base64," + btoa("small-image"))).toBe(true);
    expect(isAllowedAvatarDataUrl("data:image/svg+xml;base64," + btoa("<svg/>"))).toBe(false);
    expect(isAllowedAvatarDataUrl("data:image/png;base64," + btoa("x".repeat(100 * 1024 + 1)))).toBe(false);
  });
  it("hashes with PBKDF2-SHA256 and verifies correct, wrong and tampered passwords", async () => {
    const credential = await hashPassword("correct horse", 1_000);
    expect(Object.keys(credential).sort()).toEqual(["hash", "iterations", "salt"]);
    expect(credential.iterations).toBe(1_000);
    expect(atob(credential.salt)).toHaveLength(16);
    expect(atob(credential.hash)).toHaveLength(32);
    await expect(verifyPassword("correct horse", credential)).resolves.toBe(true);
    await expect(verifyPassword("wrong horse", credential)).resolves.toBe(false);
    await expect(verifyPassword("correct horse", {
      ...credential,
      hash: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=",
    })).resolves.toBe(false);
    await expect(verifyPassword("correct horse", {
      ...credential,
      salt: "not-base64",
    })).resolves.toBe(false);
  });

  it("normalizes email and validates email and password boundaries", () => {
    expect(normalizeEmail("  Dev.Bread@Example.COM  ")).toBe("dev.bread@example.com");
    expect(validateEmail(" dev@example.com ")).toBeNull();
    expect(validateEmail("not-an-email")).toMatch(/valid email/);
    expect(validateEmail("a".repeat(250) + "@example.com")).toMatch(/254/);
    expect(validatePassword("1234567")).toMatch(/8 characters/);
    expect(validatePassword("x".repeat(129))).toMatch(/128 characters/);
    expect(validatePassword("12345678")).toBeNull();
  });
});

describe("local profile lifecycle", () => {
  it("creates a unique account, signs out without deleting it, signs in and permanently deletes it", async () => {
    const account = await createAccount({
      displayName: "Dev Bread",
      email: "  Dev.Bread@example.com ",
      password: "profile-pass-1",
      confirmPassword: "profile-pass-1",
    });
    expect(account.email).toBe("Dev.Bread@example.com");
    expect(account.emailNormalized).toBe("dev.bread@example.com");
    expect(account.password).toMatchObject({ iterations: 210_000 });
    expect(Object.keys(account.password ?? {}).sort()).toEqual(["hash", "iterations", "salt"]);
    await expect(createAccount({
      email: "DEV.BREAD@example.com",
      password: "profile-pass-2",
      confirmPassword: "profile-pass-2",
    })).rejects.toThrow(/already exists/);

    getAccountStorage(account.id).setItem("a3:progress", "saved-progress");
    signOut();
    expect(getCurrentAccountId()).toBe("guest");
    expect(getAccountsStatus().corrupt).toBe(false);
    await expect(signIn(account.email, "wrong-password")).rejects.toThrow("Email or password is incorrect.");
    await expect(signIn("unknown@example.com", "wrong-password")).rejects.toThrow("Email or password is incorrect.");
    await signIn(" dev.bread@example.com ", "profile-pass-1");
    expect(getCurrentAccountId()).toBe(account.id);
    expect(getAccountStorage(account.id).getItem("a3:progress")).toBe("saved-progress");

    await expect(deleteCurrentAccount("profile-pass-1", false)).rejects.toThrow(/permanent/);
    await expect(deleteCurrentAccount("wrong-password", true)).rejects.toThrow("Email or password is incorrect.");
    await deleteCurrentAccount("profile-pass-1", true);
    expect(getCurrentAccountId()).toBe("guest");
    expect(getAccountStorage(account.id).getItem("a3:progress")).toBeNull();

    resetAccountsForTests();
    expect(initializeAccounts().accounts.some((item) => item.id === account.id)).toBe(false);
    expect(JSON.parse(localStorage.getItem(ACCOUNTS_STORAGE_KEY) ?? "null").accounts.some(
      (item: { id: string }) => item.id === account.id,
    )).toBe(false);
  });

  it("isolates profile namespaces and rejects a late write from a switched profile", async () => {
    const first = await createAccount({
      email: "first@example.com",
      password: "first-pass",
      confirmPassword: "first-pass",
    });
    const firstStorage = getAccountStorage(first.id);
    firstStorage.setItem("a3:personal-library", "first-library");
    firstStorage.setItem("a3:track-preferences", "first-tracks");
    firstStorage.setItem("a3:volume", "0.4");

    const second = await createAccount({
      email: "second@example.com",
      password: "second-pass",
      confirmPassword: "second-pass",
    });
    expect(getAccountStorage(second.id).getItem("a3:personal-library")).toBeNull();
    expect(getAccountStorage(second.id).getItem("a3:track-preferences")).toBeNull();
    expect(getAccountStorage(second.id).getItem("a3:volume")).toBeNull();
    expect(firstStorage.getItem("a3:personal-library")).toBe("first-library");
    expect(() => firstStorage.setItem("a3:progress", "late-save")).toThrow(/active profile changed/);
    expect(getAccountStorage(second.id).getItem("a3:progress")).toBeNull();

    await signIn(first.email, "first-pass");
    expect(getAccountStorage(first.id).getItem("a3:personal-library")).toBe("first-library");
    expect(getAccountStorage(first.id).getItem("a3:track-preferences")).toBe("first-tracks");
    expect(getAccountStorage(first.id).getItem("a3:volume")).toBe("0.4");
    expect(getAccountStorage(first.id).getItem("a3:progress")).toBeNull();
  });
});

describe("legacy profile migration and corruption handling", () => {
  it("copies legacy data into guest idempotently without deleting the original keys", () => {
    const legacyProgress = JSON.stringify({ version: 3, records: [{ url: "legacy" }] });
    const legacyPreferences = JSON.stringify({
      schemaVersion: 1,
      preferences: { theme: "light", locale: "ar", cinematicLight: false },
    });
    localStorage.setItem("a3:progress", legacyProgress);
    localStorage.setItem("a3:preferences", legacyPreferences);
    const legacyTracks = JSON.stringify({ anime3rb: { subtitle: "ar" } });
    const legacyLibrary = JSON.stringify({ version: 2, records: [] });
    localStorage.setItem("a3:track-preferences", legacyTracks);
    localStorage.setItem("a3:personal-library", legacyLibrary);
    localStorage.setItem("a3:volume", "0.35");

    const first = initializeAccounts();
    expect(first.guestAccountId).toBe("guest");
    expect(first.activeAccountId).toBeNull();
    expect(getAccountStorage("guest").getItem("a3:progress")).toBe(legacyProgress);
    expect(getAccountStorage("guest").getItem("a3:preferences")).toBe(legacyPreferences);
    expect(getAccountStorage("guest").getItem("a3:track-preferences")).toBe(legacyTracks);
    expect(getAccountStorage("guest").getItem("a3:personal-library")).toBe(legacyLibrary);
    expect(getAccountStorage("guest").getItem("a3:volume")).toBe("0.35");
    expect(localStorage.getItem("a3:progress")).toBe(legacyProgress);
    expect(localStorage.getItem("a3:preferences")).toBe(legacyPreferences);
    expect(localStorage.getItem("a3:track-preferences")).toBe(legacyTracks);
    expect(localStorage.getItem("a3:personal-library")).toBe(legacyLibrary);
    expect(localStorage.getItem("a3:volume")).toBe("0.35");
    expect(JSON.parse(localStorage.getItem("a3:device:preferences") ?? "{}")).toMatchObject({
      theme: "light",
      locale: "ar",
    });

    resetAccountsForTests();
    const second = initializeAccounts();
    expect(second.accounts).toHaveLength(1);
    expect(getAccountStorage("guest").getItem("a3:progress")).toBe(legacyProgress);
  });

  it("repairs a corrupt account index only after preserving it and migrating guest data", () => {
    const corrupt = "{unreadable-account-index";
    const legacyProgress = JSON.stringify({ records: [] });
    localStorage.setItem(ACCOUNTS_STORAGE_KEY, corrupt);
    localStorage.setItem("a3:progress", legacyProgress);

    const repaired = repairCorruptAccounts();
    expect(repaired.accounts).toHaveLength(1);
    expect(repaired.accounts[0].kind).toBe("guest");
    expect(localStorage.getItem(ACCOUNTS_STORAGE_KEY)).not.toBe(corrupt);
    expect(getAccountStorage("guest").getItem("a3:progress")).toBe(legacyProgress);
    expect(localStorage.getItem("a3:progress")).toBe(legacyProgress);

    const archives = Array.from({ length: localStorage.length }, (_, index) => localStorage.key(index))
      .filter((key): key is string => Boolean(key?.startsWith(ACCOUNTS_STORAGE_KEY + ":repair-backup:")));
    expect(archives).toHaveLength(1);
    expect(localStorage.getItem(archives[0])).toBe(corrupt);
  });

  it("preserves corrupt account records and exposes a repair/export result", () => {
    const corrupt = "{not-json";
    localStorage.setItem(ACCOUNTS_STORAGE_KEY, corrupt);
    const status = getAccountsStatus();
    expect(status.corrupt).toBe(true);
    if (status.corrupt) expect(status.rawData).toBe(corrupt);
    expect(localStorage.getItem(ACCOUNTS_STORAGE_KEY)).toBe(corrupt);
    expect(() => initializeAccounts()).toThrow(AccountsCorruptError);
  });
});
