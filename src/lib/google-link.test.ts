import { afterEach, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => ({ displayName: "Dev", emailAddress: "" })) }));
import { cancelGoogle, connectGoogle, GoogleCancelledError, GoogleReconnectError, googleToken } from "./google-link";

const askGoogle = vi.fn();
const ask = () => {
  askGoogle.mockClear();
  window.Anime3rbAndroid = { askGoogle } as unknown as NonNullable<typeof window.Anime3rbAndroid>;
};
const lastId = () => askGoogle.mock.lastCall![0] as number;
afterEach(() => { delete window.Anime3rbAndroid; });

it("takes the phone's answer to its own question only", async () => {
  ask();
  const connected = connectGoogle("profile");
  const id = lastId();
  expect(window.__kuroganeGoogle!.wanted(id)).toBe(true);
  expect(window.__kuroganeGoogle!.wanted(id + 1)).toBe(false);
  window.__kuroganeGoogle!.answer(id + 1, { token: "other", email: "x@example.com" });
  window.__kuroganeGoogle!.answer(id, { token: "t", email: "me@example.com" });
  expect(await connected).toEqual({ name: "Dev", email: "me@example.com" });
  expect(window.__kuroganeGoogle!.wanted(id)).toBe(false);

  const token = googleToken("me@example.com");
  expect(askGoogle).toHaveBeenLastCalledWith(lastId(), "me@example.com", false);
  window.__kuroganeGoogle!.answer(lastId(), { problem: "reconnect" });
  await expect(token).rejects.toBeInstanceOf(GoogleReconnectError);
});

it("ends the question when cancelled", async () => {
  ask();
  const connected = connectGoogle("profile");
  cancelGoogle();
  await expect(connected).rejects.toBeInstanceOf(GoogleCancelledError);
});
