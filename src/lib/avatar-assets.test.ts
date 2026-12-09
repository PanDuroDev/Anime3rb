import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it } from "vitest";
import {
  avatarAssetKey,
  avatarPosterKey,
  deleteAsset,
  deleteAvatarAssets,
  getAsset,
  getPickerBackground,
  getPickerBackgroundPoster,
  listAssetKeys,
  putAsset,
  resetAssetsForTests,
  resetPickerBackground,
  setPickerBackground,
  sweepOrphanAvatarAssets,
} from "./avatar-assets";

function asset(key: string, text = key) {
  return {
    key,
    blob: new Blob([text], { type: "image/webp" }),
    mime: "image/webp",
    width: 64,
    height: 64,
    animated: false,
    updatedAt: 1,
  };
}

beforeEach(() => {
  resetAssetsForTests();
});

describe("avatar asset storage", () => {
  it("stores, reads and deletes an image blob by key", async () => {
    const key = "test-avatar-read";
    await putAsset(asset(key));
    const stored = await getAsset(key);
    expect(stored?.mime).toBe("image/webp");
    expect(stored?.blob).toBeTruthy();
    await deleteAsset(key);
    expect(await getAsset(key)).toBeNull();
  });

  it("deletes avatar and poster assets for one account", async () => {
    const id = "test-account-delete";
    await putAsset(asset(avatarAssetKey(id)));
    await putAsset(asset(avatarPosterKey(id)));
    await deleteAvatarAssets(id);
    expect(await getAsset(avatarAssetKey(id))).toBeNull();
    expect(await getAsset(avatarPosterKey(id))).toBeNull();
  });

  it("sweeps avatar assets for profiles that no longer exist", async () => {
    await putAsset(asset(avatarAssetKey("test-keep")));
    await putAsset(asset(avatarAssetKey("test-orphan")));
    await putAsset(asset(avatarPosterKey("test-orphan")));
    await sweepOrphanAvatarAssets(["test-keep"]);
    expect(await getAsset(avatarAssetKey("test-keep"))).not.toBeNull();
    expect(await getAsset(avatarAssetKey("test-orphan"))).toBeNull();
    expect(await getAsset(avatarPosterKey("test-orphan"))).toBeNull();
    expect((await listAssetKeys()).filter((key) => key.includes("test-orphan"))).toHaveLength(0);
    await deleteAvatarAssets("test-keep");
  });

  it("stores and resets the device-wide picker background with its poster", async () => {
    const background = {
      blob: new Blob(["background"], { type: "image/gif" }),
      mime: "image/gif",
      width: 1920,
      height: 1080,
      animated: true,
      updatedAt: 2,
    };
    const poster = { ...background, blob: new Blob(["poster"], { type: "image/webp" }), mime: "image/webp", animated: false };
    await setPickerBackground(background, poster);
    expect(await getPickerBackground()).toMatchObject({ mime: "image/gif", animated: true });
    expect(await getPickerBackgroundPoster()).toMatchObject({ mime: "image/webp", animated: false });
    await setPickerBackground(poster);
    expect(await getPickerBackgroundPoster()).toBeNull();
    await resetPickerBackground();
    expect(await getPickerBackground()).toBeNull();
  });
});
