import { describe, expect, it } from "vitest";
import type { Source } from "./api";
import {
  isAllowedEmbeddedPlayerTarget,
  resolvePlaybackTarget,
} from "./embedded-player";

const directSource: Source = {
  label: "720p",
  res: 720,
  premium: false,
  src: "https://cdn.example.test/video.mp4",
};

describe("embedded player allowlist", () => {
  it("accepts only the exact HTTPS TopCinema hosts", () => {
    for (const url of [
      "https://topcinema.media/embed/film/1",
      "https://web.topcinema.cam/player?id=1",
      "https://web10.topcinema.cam/embed/episode/2",
      "https://mp5.okhd.site/embed-6vmsvu62usaz.html",
      "https://rty1.film77.xyz/embed-evxm4nwfuabh.html",
      "https://vidoba.org/embed/1",
      "https://mp4plus.org/embed-0bwbsp7wkdo2.html",
      "https://voe.sx/e/1",
      "https://play.abyssplayer.com/embed/1",
      "https://down.vidtube.one/embed-1a4247ufqyva.html",
      "https://okstream.online/embed-a4gch5k74nim.html",
      "https://d0o0d.com/e/rkamvumdr7ax",
      "https://streamtape.cc/e/rorJAqlxMMfbjbX",
      "https://ok.ru/videoembed/6988493818565",
    ]) {
      expect(isAllowedEmbeddedPlayerTarget({ type: "embed", provider: "topcinema", url })).toBe(true);
    }
  });

  it("accepts only the exact HTTPS CNo embed hosts", () => {
    expect(
      isAllowedEmbeddedPlayerTarget({
        type: "embed",
        provider: "vidfast",
        url: "https://vidfast.vc/movie/969681?autoPlay=true",
      })
    ).toBe(true);
    expect(
      isAllowedEmbeddedPlayerTarget({
        type: "embed",
        provider: "cinesrc",
        url: "https://cinesrc.st/embed/movie/969681?autoplay=true",
      })
    ).toBe(true);
    for (const [provider, url] of [
      ["vidfast", "http://vidfast.vc/movie/1"],
      ["vidfast", "https://vidfast.vc.attacker.example/movie/1"],
      ["cinesrc", "https://attacker.cinesrc.st/embed/1"],
      ["vidfast", "https://vidfast.vc:8443/movie/1"],
    ] as const) {
      expect(isAllowedEmbeddedPlayerTarget({ type: "embed", provider, url })).toBe(false);
    }
  });

  it("rejects lookalikes, subdomains, non-HTTPS URLs and unsafe URL authorities", () => {
    for (const url of [
      "http://topcinema.media/embed/1",
      "https://topcinema.media.attacker.example/embed/1",
      "https://attacker.topcinema.media/embed/1",
      "https://topcinema.media:8443/embed/1",
      "https://user@topcinema.media/embed/1",
      "https://topcinema.media/embed/1#fragment",
      "https://topcinema.media./embed/1",
      "http://mp5.okhd.site/embed-1.html",
      "https://mp5.okhd.site.attacker.example/embed-1.html",
      "https://attacker.mp5.okhd.site/embed-1.html",
      "https://mp5.okhd.site:8443/embed-1.html",
      "https://user@voe.sx/e/1",
      "https://voe.sx/e/1#fragment",
      "https://voe.sx./e/1",
    ]) {
      expect(isAllowedEmbeddedPlayerTarget({ type: "embed", provider: "topcinema", url })).toBe(false);
    }
  });

  it("does not let an unrecognized provider reuse an approved hostname", () => {
    expect(isAllowedEmbeddedPlayerTarget({
      type: "embed",
      provider: "unknown",
      url: "https://topcinema.media/embed/1",
    })).toBe(false);
  });

  it("keeps legacy direct sources on the direct-media path", () => {
    expect(resolvePlaybackTarget(directSource)).toEqual({
      type: "direct",
      url: directSource.src,
    });
  });

  it("rejects embed targets whose URL differs from the source alias", () => {
    expect(resolvePlaybackTarget({
      ...directSource,
      src: "https://attacker.example/embed/1",
      target: { type: "embed", provider: "topcinema", url: "https://topcinema.media/embed/1" },
    })).toBeNull();
  });

  it("rejects an embed marker for an unapproved host instead of reclassifying it as direct", () => {
    expect(resolvePlaybackTarget({
      ...directSource,
      src: "https://attacker.example/embed/1",
      target: { type: "embed", provider: "unsupported", url: "https://attacker.example/embed/1" },
    })).toBeNull();
  });
});
