import { beforeEach, describe, expect, it } from "vitest";
import { getAccountStorage } from "./accounts";
import {
  chooseTrackId,
  parseTranscriptVtt,
  readAllTrackPreferences,
  readTrackPreferences,
  writeTrackPreference,
} from "./media-tracks";

describe("provider-scoped track preferences", () => {
  beforeEach(() => localStorage.clear());

  it("persists subtitle and audio choices independently per provider", () => {
    writeTrackPreference("anime3rb", "subtitle", "ar-vtt");
    writeTrackPreference("anime3rb", "audio", "ja");
    writeTrackPreference("other-provider", "subtitle", "en-vtt");

    expect(readTrackPreferences("anime3rb")).toEqual({
      subtitle: "ar-vtt",
      audio: "ja",
    });
    expect(readTrackPreferences("other-provider")).toEqual({
      subtitle: "en-vtt",
      audio: null,
    });
  });

  it("stores track choices under the active profile and reads the complete snapshot", () => {
    writeTrackPreference("anime3rb", "subtitle", "ar-vtt");
    expect(readAllTrackPreferences()).toEqual({ anime3rb: { subtitle: "ar-vtt", audio: null } });
    expect(getAccountStorage().getItem("a3:track-preferences")).not.toBeNull();
    expect(localStorage.getItem("a3:track-preferences")).toBeNull();
  });

  it("keeps explicit subtitle Off separate from an unset preference", () => {
    writeTrackPreference("anime3rb", "subtitle", "off");
    expect(readTrackPreferences("anime3rb").subtitle).toBe("off");
    expect(readTrackPreferences("other-provider").subtitle).toBeNull();
  });

  it("treats malformed storage as an empty preference set", () => {
    localStorage.setItem("a3:track-preferences", "{broken");
    expect(readTrackPreferences("anime3rb")).toEqual({ subtitle: null, audio: null });
  });
});

describe("track selection", () => {
  const tracks = [
    { id: "ja", language: "ja" },
    { id: "ar", language: "ar", isDefault: true },
    { id: "en", language: "en" },
  ];

  it("uses a still-available saved choice before defaults", () => {
    expect(chooseTrackId(tracks, "ja", ["en"])).toBe("ja");
  });

  it("uses the provider default before the browser language", () => {
    expect(chooseTrackId(tracks, null, ["en"])).toBe("ar");
  });

  it("matches a browser language when there is no provider default", () => {
    expect(chooseTrackId([{ id: "ja", language: "ja" }, { id: "en", language: "en-US" }], null, ["en-GB"])).toBe("en");
  });

  it("falls back to the first track and honors explicit Off", () => {
    expect(chooseTrackId([{ id: "first" }, { id: "second" }], null)).toBe("first");
    expect(chooseTrackId(tracks, "off", ["ar"])).toBeNull();
    expect(chooseTrackId(tracks, "missing", [])).toBe("ar");
  });
});

describe("subtitle transcript parsing", () => {
  it("parses timed cues and strips WebVTT presentation tags", () => {
    const cues = parseTranscriptVtt(
      "WEBVTT\n\n00:00:01.000 --> 00:00:02.500\n<i>Hello</i> there\n\n00:00:03.000 --> 00:00:04.000\nSecond line",
    );
    expect(cues).toEqual([
      { start: 1, end: 2.5, text: "Hello there" },
      { start: 3, end: 4, text: "Second line" },
    ]);
  });

  it("ignores notes and malformed or empty cues", () => {
    const cues = parseTranscriptVtt(
      "WEBVTT\n\nNOTE credits\nignore this\n\n00:00:02.000 --> 00:00:01.000\nBackwards\n\n00:00:03.000 --> 00:00:04.000\n",
    );
    expect(cues).toEqual([]);
  });
});
