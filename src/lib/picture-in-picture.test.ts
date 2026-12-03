import { expect, it } from "vitest";
import {
  isEmbeddedContext,
  pictureInPictureUnavailableReason,
  supportsPictureInPicture,
} from "./picture-in-picture";

const pipVideo = {
  requestPictureInPicture: () => Promise.resolve({} as PictureInPictureWindow),
} as unknown as HTMLVideoElement;

const pipDocument = { pictureInPictureEnabled: true } as Document;
const availableEnvironment = { embedded: false, androidApp: false };

it("detects top-level and iframe contexts", () => {
  const sameWindow = {} as Window;
  expect(isEmbeddedContext({
    self: sameWindow,
    top: sameWindow as unknown as WindowProxy,
  })).toBe(false);

  expect(isEmbeddedContext({
    self: {} as Window,
    top: {} as WindowProxy,
  })).toBe(true);
});

it("fails closed when the frame relationship cannot be inspected", () => {
  const target = Object.defineProperty({}, "top", {
    get() { throw new Error("cross-origin frame access"); },
  }) as Pick<Window, "self" | "top">;
  Object.defineProperty(target, "self", { value: {} });
  expect(isEmbeddedContext(target)).toBe(true);
});

it("allows PiP only when the standard media APIs are available", () => {
  expect(supportsPictureInPicture(pipDocument, pipVideo, availableEnvironment)).toBe(true);
  expect(supportsPictureInPicture(
    { pictureInPictureEnabled: false } as Document,
    pipVideo,
    availableEnvironment,
  )).toBe(false);
  expect(supportsPictureInPicture(pipDocument, null, availableEnvironment)).toBe(false);
  expect(supportsPictureInPicture(
    pipDocument,
    {} as HTMLVideoElement,
    availableEnvironment,
  )).toBe(false);
});

it("blocks PiP in embedded documents and the Android app WebView", () => {
  expect(supportsPictureInPicture(pipDocument, pipVideo, {
    embedded: true,
    androidApp: false,
  })).toBe(false);
  expect(supportsPictureInPicture(pipDocument, pipVideo, {
    embedded: false,
    androidApp: true,
  })).toBe(false);
});

it("explains why embedded playback cannot use PiP", () => {
  expect(pictureInPictureUnavailableReason({
    embedded: true,
    androidApp: false,
  })).toBe("Picture-in-picture is unavailable when the player is embedded in another page.");
});
