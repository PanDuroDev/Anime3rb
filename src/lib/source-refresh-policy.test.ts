import { describe, expect, it } from "vitest";
import { isRetryableMediaFailure, isSignedSourceUrl } from "./source-refresh-policy";

describe("signed source recovery", () => {
  it("recognizes short-lived provider URLs", () => {
    expect(isSignedSourceUrl("https://video.example.test/a.mp4?token=abc&expires=123")).toBe(true);
    expect(isSignedSourceUrl("https://video.example.test/a.mp4?token=abc")).toBe(false);
    expect(isSignedSourceUrl("not a url")).toBe(false);
  });

  it("treats WebView2's empty code 4 only as retryable for signed URLs", () => {
    expect(isRetryableMediaFailure(4, "", "https://video.example.test/a.mp4?token=abc&expires=123")).toBe(true);
    expect(isRetryableMediaFailure(4, "", "https://cdn.example.test/a.mp4")).toBe(false);
    expect(isRetryableMediaFailure(4, "decode failure", "https://video.example.test/a.mp4?token=abc&expires=123")).toBe(true);
    expect(isRetryableMediaFailure(3, "", "https://video.example.test/a.mp4?token=abc&expires=123")).toBe(false);
  });
});
