import { webcrypto } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  ACCOUNTS_STORAGE_KEY,
  AccountsCorruptError,
  changePassword,
  createAccount,
  createRecoveryCode,
  deleteForgottenAccount,
  isAccountRemembered,
  removePassword,
  resetPassword,
  setStaySignedIn,
  deleteCurrentAccount,
  getAccountStorage,
  getAccountsStatus,
  getCurrentAccountId,
  hashPassword,
  initializeAccounts,
  isProfilePickerRequired,
  lockProfileForNewSession,
  createInitialAvatar,
  isAllowedAvatarDataUrl,
  MAX_LOCAL_ACCOUNTS,
  normalizeDisplayName,
  repairCorruptAccounts,
  normalizeEmail,
  resetAccountsForTests,
  signIn,
  signInToAccount,
  signOut,
  splitSharedProfileData,
  sweepOrphanProfileKeys,
  updateCurrentProfile,
  validateDisplayName,
  validateEmail,
  validatePassword,
  verifyPassword,
} from "./accounts";
import { isStorageFullError } from "./storage-warning";

beforeEach(() => {
  localStorage.clear();
  resetAccountsForTests();
  vi.stubGlobal("crypto", webcrypto);
});

describe("local account credentials", () => {
  it("generates deterministic initials and accepts only small raster avatar data URLs", () => {
    expect(createInitialAvatar("Dev Bread", "dev@example.com")).toEqual(createInitialAvatar("Dev Bread", "dev@example.com"));
    expect(createInitialAvatar("Dev Bread")).toMatchObject({ kind: "initials", initials: "DB" });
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
    // The interface is English-only, so a legacy Arabic locale migrates as English.
    expect(JSON.parse(localStorage.getItem("a3:device:preferences") ?? "{}")).toMatchObject({
      theme: "light",
      locale: "en",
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

describe("profile picker support", () => {
  it("signs in by profile id without requiring an email lookup", async () => {
    const account = await createAccount({
      email: "picker@example.com",
      password: "picker-pass",
      confirmPassword: "picker-pass",
    });
    signOut();
    expect(getCurrentAccountId()).toBe("guest");
    await expect(signInToAccount(account.id, "wrong-pass")).rejects.toThrow("Email or password is incorrect.");
    await signInToAccount(account.id, "picker-pass");
    expect(getCurrentAccountId()).toBe(account.id);
  });

  it("changes the password only after verifying the current one", async () => {
    const account = await createAccount({
      email: "change@example.com",
      password: "old-pass-1",
      confirmPassword: "old-pass-1",
    });
    await expect(changePassword("wrong-pass", "new-pass-1", "new-pass-1")).rejects.toThrow(/incorrect/);
    await expect(changePassword("old-pass-1", "short", "short")).rejects.toThrow(/8 characters/);
    await changePassword("old-pass-1", "new-pass-1", "new-pass-1");
    signOut();
    await expect(signIn(account.email, "old-pass-1")).rejects.toThrow(/incorrect/);
    await signIn(account.email, "new-pass-1");
    expect(getCurrentAccountId()).toBe(account.id);
  });

  it("enforces the eight profile limit", async () => {
    for (let index = 0; index < MAX_LOCAL_ACCOUNTS; index += 1) {
      await createAccount({
        email: `profile-${index}@example.com`,
        password: "same-pass",
        confirmPassword: "same-pass",
      });
    }
    await expect(createAccount({
      email: "overflow@example.com",
      password: "same-pass",
      confirmPassword: "same-pass",
    })).rejects.toThrow(/maximum of 8 profiles/);
    const status = getAccountsStatus();
    expect(status.corrupt).toBe(false);
    if (!status.corrupt) {
      expect(status.accounts.filter((item) => item.kind === "account")).toHaveLength(MAX_LOCAL_ACCOUNTS);
    }
  });

  it("normalizes display names and strips control characters", () => {
    expect(normalizeDisplayName("  Dev\u0000 Bread\u001f  ")).toBe("Dev Bread");
    expect(normalizeDisplayName("x".repeat(80))).toHaveLength(60);
    expect(validateDisplayName("   ")).toMatch(/display name/);
  });

  it("updates bundled and upload avatars and removes orphan profile keys", async () => {
    const account = await createAccount({
      email: "avatar@example.com",
      password: "avatar-pass",
      confirmPassword: "avatar-pass",
    });
    expect(updateCurrentProfile({ displayName: "New Name" }).displayName).toBe("New Name");
    expect(updateCurrentProfile({ avatar: { kind: "bundled", id: "fox" } }).avatar).toEqual({ kind: "bundled", id: "fox" });
    expect(updateCurrentProfile({ displayName: "Renamed" }).avatar).toEqual({ kind: "bundled", id: "fox" });
    expect(updateCurrentProfile({ avatar: createInitialAvatar("Old Name") }).avatar).toMatchObject({ kind: "initials" });
    expect(updateCurrentProfile({ displayName: "Zed" }).avatar).toMatchObject({ kind: "initials", initials: "ZE" });
    expect(updateCurrentProfile({
      avatar: { kind: "upload", assetKey: `avatar:${account.id}`, posterKey: `avatar-poster:${account.id}` },
    }).avatar).toMatchObject({ kind: "upload" });
    expect(() => updateCurrentProfile({ avatar: { kind: "bundled", id: "not-a-glyph" } })).toThrow(/supported avatar/);

    localStorage.setItem("a3:account:ghost:progress", "orphan");
    localStorage.setItem(`a3:account:${account.id}:progress`, "kept");
    sweepOrphanProfileKeys();
    expect(localStorage.getItem("a3:account:ghost:progress")).toBeNull();
    expect(getAccountStorage(account.id).getItem("a3:progress")).toBe("kept");
  });
});

describe("repairing a damaged account index keeps profiles and their data", () => {
  async function seedProfile(email: string) {
    const account = await createAccount({ email, password: "repair-pass", confirmPassword: "repair-pass" });
    getAccountStorage(account.id).setItem("a3:progress", "progress of " + email);
    return account;
  }

  it("reads an index whose avatar this release no longer supports instead of calling it corrupt", async () => {
    const account = await seedProfile("avatar-gone@example.com");
    const stored = JSON.parse(localStorage.getItem(ACCOUNTS_STORAGE_KEY) ?? "{}");
    stored.accounts = stored.accounts.map((item: { id: string }) =>
      item.id === account.id ? { ...item, avatar: { kind: "bundled", id: "removed-picture" } } : item);
    localStorage.setItem(ACCOUNTS_STORAGE_KEY, JSON.stringify(stored));
    resetAccountsForTests();

    const status = getAccountsStatus();
    if (status.corrupt) throw new Error("The account index should have been readable.");
    expect(status.accounts.find((item) => item.id === account.id)?.avatar).toMatchObject({ kind: "initials" });
  });

  it("brings valid accounts back and never sweeps the data of ones it could not", async () => {
    const kept = await seedProfile("kept@example.com");
    const broken = await seedProfile("broken@example.com");
    await signOut();
    const stored = JSON.parse(localStorage.getItem(ACCOUNTS_STORAGE_KEY) ?? "{}");
    stored.accounts = stored.accounts.map((item: { id: string }) =>
      item.id === broken.id ? { ...item, createdAt: "not a number" } : item);
    localStorage.setItem(ACCOUNTS_STORAGE_KEY, JSON.stringify(stored));
    resetAccountsForTests();
    expect(getAccountsStatus().corrupt).toBe(true);

    const repaired = repairCorruptAccounts();
    expect(repaired.accounts.map((item) => item.id)).toEqual(expect.arrayContaining(["guest", kept.id]));
    expect(repaired.accounts.some((item) => item.id === broken.id)).toBe(false);

    // The next launch sweeps orphans; neither profile's data may go.
    sweepOrphanProfileKeys();
    expect(getAccountStorage(kept.id).getItem("a3:progress")).toBe("progress of kept@example.com");
    expect(localStorage.getItem(`a3:account:${broken.id}:progress`)).toBe("progress of broken@example.com");
  });

  it("does not fail when the guest already has newer data than the legacy copy", () => {
    localStorage.setItem(ACCOUNTS_STORAGE_KEY, "{unreadable");
    localStorage.setItem("a3:progress", "legacy");
    localStorage.setItem("a3:account:guest:progress", "newer guest data");

    expect(() => repairCorruptAccounts()).not.toThrow();
    expect(getAccountStorage("guest").getItem("a3:progress")).toBe("newer guest data");
  });
});

describe("password profiles after a restart", () => {
  it("stays signed in across a reload but asks for the password after a restart", async () => {
    const account = await createAccount({ email: "locked@example.com", password: "locked-pass", confirmPassword: "locked-pass" });
    expect(getCurrentAccountId()).toBe(account.id);

    // A reload keeps sessionStorage: still unlocked.
    lockProfileForNewSession();
    expect(getCurrentAccountId()).toBe(account.id);

    // A restart clears sessionStorage: back to Who's watching?.
    sessionStorage.clear();
    resetAccountsForTests();
    lockProfileForNewSession();
    expect(getCurrentAccountId()).toBe("guest");
    expect(isProfilePickerRequired()).toBe(true);
    expect(getAccountStorage(account.id).getItem("a3:progress")).toBeNull();
  });
});

describe("what belongs to one profile", () => {
  const newAccount = () => createAccount({ email: "a@example.com", password: "password1", confirmPassword: "password1" });
  const server = "a3:playback-server:anime3rb:naruto";

  it("keeps music, chosen servers and copies of damaged data in the profile", async () => {
    const keys = ["music-liked", "music-recent", "kurogane-keyboard-pins", server, "a3:progress:corrupt:1"];
    for (const key of keys) getAccountStorage().setItem(key, "guest's");
    const account = await newAccount();
    for (const key of keys) {
      expect(getAccountStorage().getItem(key), key).toBeNull();
      expect(localStorage.getItem(key), key).toBeNull();
      getAccountStorage().setItem(key, "mine");
    }
    await deleteCurrentAccount("password1", true);
    expect(Object.keys(localStorage).filter((key) => key.includes(account.id))).toEqual([]);
    for (const key of keys) expect(getAccountStorage().getItem(key), key).toBe("guest's");
  });

  it("gives data that was shared to the only profile", () => {
    initializeAccounts();
    for (const key of ["music-liked", "music-recent", server]) localStorage.setItem(key, "old");
    splitSharedProfileData();
    for (const key of ["music-liked", "music-recent", server]) {
      expect(getAccountStorage().getItem(key), key).toBe("old");
      expect(localStorage.getItem(key), key).toBeNull();
    }
  });

  it("gives every profile the shared likes, and nobody someone else's history", async () => {
    const account = await newAccount();
    for (const key of ["music-liked", "music-recent", server]) localStorage.setItem(key, "old");
    splitSharedProfileData();
    for (const id of [account.id, "guest"]) {
      expect(getAccountStorage(id).getItem("music-liked")).toBe("old");
      expect(getAccountStorage(id).getItem("music-recent")).toBeNull();
      expect(getAccountStorage(id).getItem(server)).toBeNull();
    }
    expect(localStorage.getItem("music-recent")).toBeNull();
  });

  it("still names a full device, so the person is told", () => {
    initializeAccounts();
    const write = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new DOMException("full", "QuotaExceededError"); });
    let error: unknown;
    try { getAccountStorage().setItem("a3:progress", "x"); } catch (caught) { error = caught; } finally { write.mockRestore(); }
    expect(isStorageFullError(error)).toBe(true);
  });

  it("deletes a repair backup that names the deleted profile", async () => {
    const account = await newAccount();
    localStorage.setItem(ACCOUNTS_STORAGE_KEY + ":repair-backup:1", localStorage.getItem(ACCOUNTS_STORAGE_KEY)!);
    await deleteCurrentAccount("password1", true);
    expect(Object.values({ ...localStorage }).join()).not.toContain(account.email);
  });
});

describe("optional email and password", () => {
  it("makes several profiles with only a name, opens them at once and reads them back", async () => {
    const first = await createAccount({ displayName: "One" });
    const second = await createAccount({ displayName: "Two" });
    expect(getAccountsStatus().corrupt).toBe(false);
    expect((await signInToAccount(first.id)).id).toBe(first.id);
    await expect(signIn("", "")).rejects.toThrow("Email or password is incorrect.");
    sessionStorage.clear();
    lockProfileForNewSession();
    expect(getCurrentAccountId()).toBe(first.id);
    await expect(createAccount({})).rejects.toThrow("Enter a display name.");
    await expect(createAccount({ displayName: "X", password: "long enough", confirmPassword: "other" })).rejects.toThrow(/do not match/);
    expect(second.email).toBe("");
    repairCorruptAccounts();
    expect(getAccountsStatus()).toMatchObject({ corrupt: false });
  });

  it("adds, changes and removes a password and an email", async () => {
    const account = await createAccount({ displayName: "One" });
    await createAccount({ displayName: "Two", email: "two@example.com" });
    await signInToAccount(account.id);
    expect(() => updateCurrentProfile({ email: "TWO@example.com" })).toThrow(/already exists/);
    expect(() => updateCurrentProfile({ email: "nope" })).toThrow(/valid email/);
    expect(updateCurrentProfile({ email: "one@example.com" }).emailNormalized).toBe("one@example.com");
    await changePassword("", "first-password", "first-password");
    await expect(removePassword("wrong-password")).rejects.toThrow(/incorrect/);
    const code = await createRecoveryCode("first-password");
    await removePassword("first-password");
    expect(getAccountsStatus()).toMatchObject({ current: { password: null, recovery: null } });
    await expect(resetPassword(account.id, code, "new-password", "new-password")).rejects.toThrow(/recovery code/);
    await deleteCurrentAccount("", true);
    expect(getCurrentAccountId()).toBe("guest");
  });
});

describe("staying signed in", () => {
  const restart = () => { sessionStorage.clear(); lockProfileForNewSession(); };

  it("opens the profile at the next start until its person signs out or turns it off", async () => {
    const account = await createAccount({ displayName: "One", password: "some-password", confirmPassword: "some-password", staySignedIn: true });
    restart();
    expect(getCurrentAccountId()).toBe(account.id);
    setStaySignedIn(false);
    restart();
    expect(getCurrentAccountId()).toBe("guest");
    await signInToAccount(account.id, "some-password", true);
    signOut();
    expect(isAccountRemembered(account.id)).toBe(false);
    await signInToAccount(account.id, "some-password");
    restart();
    expect(getCurrentAccountId()).toBe("guest");
  });
});

describe("a forgotten password", () => {
  it("is replaced with the recovery code, which works once and is kept only as a hash", async () => {
    const account = await createAccount({ displayName: "One", password: "old-password", confirmPassword: "old-password" });
    const code = await createRecoveryCode("old-password");
    expect(code).toMatch(/^([0-9A-HJKMNP-TV-Z]{5}-){3}[0-9A-HJKMNP-TV-Z]{5}$/);
    expect(localStorage.getItem(ACCOUNTS_STORAGE_KEY)).not.toContain(code.slice(0, 5));
    getAccountStorage().setItem("a3:progress", "kept");
    signOut();

    await expect(resetPassword(account.id, "AAAAA-AAAAA-AAAAA-AAAAA", "new-password", "new-password")).rejects.toThrow(/incorrect/);
    expect(getCurrentAccountId()).toBe("guest");
    const next = await resetPassword(account.id, ` ${code.toLowerCase().replace(/-/g, " ")} `, "new-password", "new-password");
    expect(getCurrentAccountId()).toBe(account.id);
    expect(getAccountStorage().getItem("a3:progress")).toBe("kept");
    signOut();
    await expect(signInToAccount(account.id, "old-password")).rejects.toThrow();
    await expect(resetPassword(account.id, code, "other-password", "other-password")).rejects.toThrow(/incorrect/);
    expect(next).not.toBe(code);
    await signInToAccount(account.id, "new-password");
  });

  it("lets the profile be deleted by its name, without opening it", async () => {
    const account = await createAccount({ displayName: "Lost One", password: "old-password", confirmPassword: "old-password" });
    getAccountStorage().setItem("a3:progress", "data");
    signOut();
    await expect(deleteForgottenAccount(account.id, "lost one", true)).rejects.toThrow(/exactly/);
    await expect(deleteForgottenAccount(account.id, "Lost One", false)).rejects.toThrow(/permanent/);
    await deleteForgottenAccount(account.id, "Lost One", true);
    expect(isProfilePickerRequired()).toBe(false);
    expect(Object.keys(localStorage).some((key) => key.includes(account.id))).toBe(false);
  });
});
