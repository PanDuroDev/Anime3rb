export type PictureInPictureEnvironment = {
  embedded: boolean;
  androidApp: boolean;
};

/** Detect when the app document is running inside another page's iframe. */
export function isEmbeddedContext(targetWindow: Pick<Window, "self" | "top">): boolean {
  try {
    return targetWindow.self !== targetWindow.top;
  } catch {
    // A sandboxed or cross-origin frame must fail closed.
    return true;
  }
}

/**
 * PiP is intentionally unavailable inside an embedding page and in the
 * Android Tauri WebView. Other platforms are enabled only when the browser
 * exposes the standard document and video-element APIs.
 */
export function supportsPictureInPicture(
  targetDocument: Pick<Document, "pictureInPictureEnabled">,
  video: HTMLVideoElement | null,
  environment: PictureInPictureEnvironment,
): boolean {
  return (
    !environment.embedded &&
    !environment.androidApp &&
    targetDocument.pictureInPictureEnabled === true &&
    Boolean(video && typeof video.requestPictureInPicture === "function")
  );
}

export function pictureInPictureUnavailableReason(
  environment: PictureInPictureEnvironment,
): string {
  if (environment.embedded) {
    return "Picture-in-picture is unavailable when the player is embedded in another page.";
  }
  if (environment.androidApp) {
    return "Picture-in-picture is unavailable in the Android app.";
  }
  return "Picture-in-picture is not supported on this platform.";
}
