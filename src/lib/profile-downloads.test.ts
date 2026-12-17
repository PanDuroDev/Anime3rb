import "fake-indexeddb/auto";
import { webcrypto } from "node:crypto";
import { IDBFactory } from "fake-indexeddb";
import { invoke } from "@tauri-apps/api/core";
import { beforeEach, expect, it, vi } from "vitest";
import { createAccount, deleteCurrentAccount, GUEST_ACCOUNT_ID, resetAccountsForTests, sweepOrphanAssets } from "./accounts";
import { episodeRecords, musicFileRecords, songRecords } from "./profile-downloads";

const stores = [episodeRecords, songRecords, musicFileRecords];
const fill = (accountId: string) => Promise.all(stores.map((transaction) =>
  transaction("readwrite", (store) => store.put({ key: `${accountId}|a`, id: `${accountId}-a`, file: `${accountId}-file`, accountId }))));
const owners = async () => Promise.all(stores.map(async (transaction) =>
  (await transaction("readonly", (store) => store.getAll() as IDBRequest<{ accountId: string }[]>)).map((entry) => entry.accountId)));

beforeEach(() => {
  localStorage.clear();
  resetAccountsForTests();
  vi.stubGlobal("crypto", webcrypto);
  globalThis.indexedDB = new IDBFactory();
  vi.mocked(invoke).mockResolvedValue(undefined);
});

it("deletes a profile's episodes, songs and music files with the profile", async () => {
  const account = await createAccount({ email: "a@example.com", password: "password1", confirmPassword: "password1" });
  await fill(account.id);
  await fill(GUEST_ACCOUNT_ID);
  await deleteCurrentAccount("password1", true);
  expect(await owners()).toEqual([[GUEST_ACCOUNT_ID], [GUEST_ACCOUNT_ID], [GUEST_ACCOUNT_ID]]);
  expect(vi.mocked(invoke).mock.calls).toEqual([["google_forget", { profile: account.id }], ["episode_file_remove", { id: `${account.id}-file` }]]);
});

it("sweeps what profiles deleted by earlier versions left, and nothing while the accounts are damaged", async () => {
  await createAccount({ email: "a@example.com", password: "password1", confirmPassword: "password1" });
  await fill("gone");
  await fill(GUEST_ACCOUNT_ID);
  const accounts = localStorage.getItem("a3:accounts")!;
  localStorage.setItem("a3:accounts", "{damaged");
  await sweepOrphanAssets();
  expect((await owners())[0]).toHaveLength(2);
  localStorage.setItem("a3:accounts", accounts);
  await sweepOrphanAssets();
  expect(await owners()).toEqual([[GUEST_ACCOUNT_ID], [GUEST_ACCOUNT_ID], [GUEST_ACCOUNT_ID]]);
});
