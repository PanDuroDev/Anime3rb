import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MusicTrack, PlayableItem } from "./music-api";

const api = vi.hoisted(() => ({
  musicStream: vi.fn(async ({ id }: { id: string }) => ({ url: `https://cdn.example/${id}.mp3`, fullLength: true })),
  musicImage: vi.fn(async () => "blob:art"),
}));
vi.mock("./music-api", async (importOriginal) => ({ ...(await importOriginal<typeof import("./music-api")>()), ...api }));

const song = (n: number): PlayableItem => ({
  kind: "track",
  track: { id: `audius:${n}`, source: "audius", title: `Song ${n}`, artist: "A", fullLength: true, explicit: false } satisfies MusicTrack,
});
const songs = [1, 2, 3, 4, 5].map(song);
const station = (id: string): PlayableItem => ({ kind: "station", station: { id: `radio:${id}`, name: id, tags: [], url: `https://radio.example/${id}` } });
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

let player: typeof import("./music-player");
let paused = true;

beforeEach(async () => {
  vi.resetModules();
  localStorage.clear();
  paused = true;
  vi.spyOn(HTMLMediaElement.prototype, "play").mockImplementation(async function (this: HTMLMediaElement) {
    paused = false;
    this.dispatchEvent(new Event("playing"));
  });
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(function (this: HTMLMediaElement) {
    if (paused) return;
    paused = true;
    this.dispatchEvent(new Event("pause"));
  });
  vi.spyOn(HTMLMediaElement.prototype, "paused", "get").mockImplementation(() => paused);
  vi.spyOn(HTMLMediaElement.prototype, "load").mockImplementation(() => undefined);
  player = await import("./music-player");
});
afterEach(() => {
  vi.restoreAllMocks();
});

const titles = () => player.getMusicPlayerState().queue.map((item) => (item.kind === "track" ? item.track.id : item.station.id));
const current = () => {
  const item = player.currentItem();
  return item?.kind === "track" ? item.track.id : item?.station.id;
};

describe("music player", () => {
  it("plays a queue from the chosen song with a fresh stream link", async () => {
    player.playQueue(songs, 2);
    await flush();
    expect(current()).toBe("audius:3");
    expect(api.musicStream).toHaveBeenCalledWith(expect.objectContaining({ id: "audius:3" }));
    expect(player.getMusicPlayerState().status).toBe("playing");
  });

  it("moves through the queue and restarts the song when it has played a while", async () => {
    player.playQueue(songs, 0);
    await flush();
    player.next();
    await flush();
    expect(current()).toBe("audius:2");
    player.previous();
    await flush();
    expect(current()).toBe("audius:1");
  });

  it("queues songs to play next and at the end", async () => {
    player.playQueue(songs.slice(0, 2), 0);
    await flush();
    player.addToQueue(song(9));
    player.playNext(song(8));
    expect(titles()).toEqual(["audius:1", "audius:8", "audius:2", "audius:9"]);
    player.removeFromQueue(1);
    expect(titles()).toEqual(["audius:1", "audius:2", "audius:9"]);
  });

  it("shuffles the rest of the queue and restores its order", async () => {
    player.playQueue(songs, 1);
    await flush();
    player.toggleShuffle();
    expect(current()).toBe("audius:2");
    expect(player.getMusicPlayerState().index).toBe(0);
    expect([...titles()].sort()).toEqual(songs.map((item) => (item.kind === "track" ? item.track.id : "")).sort());
    player.toggleShuffle();
    expect(titles()).toEqual(["audius:1", "audius:2", "audius:3", "audius:4", "audius:5"]);
    expect(current()).toBe("audius:2");
  });

  it("cycles repeat and remembers it", () => {
    player.cycleRepeat();
    expect(player.getMusicPlayerState().repeat).toBe("all");
    player.cycleRepeat();
    expect(player.getMusicPlayerState().repeat).toBe("one");
    expect(JSON.parse(localStorage.getItem("a3:music-player") ?? "{}").repeat).toBe("one");
    player.cycleRepeat();
    expect(player.getMusicPlayerState().repeat).toBe("off");
  });

  it("wraps to the start with repeat all and stops at the end without it", async () => {
    player.playQueue(songs.slice(0, 2), 1);
    await flush();
    player.next();
    await flush();
    expect(current()).toBe("audius:2");
    player.cycleRepeat();
    player.next();
    await flush();
    expect(current()).toBe("audius:1");
  });

  it("plays a station's own https link without asking Rust", async () => {
    player.playItem({ kind: "station", station: { id: "radio:x", name: "X", tags: [], url: "https://radio.example/live" } });
    await flush();
    expect(api.musicStream).not.toHaveBeenCalled();
    expect(player.getMusicPlayerState().status).toBe("playing");
  });

  it("stops and clears everything", async () => {
    player.playQueue(songs, 0);
    await flush();
    player.stopMusic();
    expect(player.getMusicPlayerState()).toMatchObject({ queue: [], index: -1, status: "idle" });
  });

  it("keeps a pause made while the stream is still loading", async () => {
    let release!: () => void;
    api.musicStream.mockImplementationOnce(({ id }: { id: string }) => new Promise((resolve) => {
      release = () => resolve({ url: `https://cdn.example/${id}.mp3`, fullLength: true });
    }));
    player.playQueue(songs, 0);
    expect(player.getMusicPlayerState().status).toBe("loading");
    player.pauseMusic();
    // The device is checked for a downloaded copy before the stream is asked for.
    await vi.waitFor(() => expect(release).toBeTypeOf("function"));
    release();
    await flush();
    expect(HTMLMediaElement.prototype.play).not.toHaveBeenCalled();
    expect(player.getMusicPlayerState().status).toBe("paused");
  });

  it("pauses YouTube again when it starts after a pause made while loading", async () => {
    const posted: string[] = [];
    const youtube = await import("./youtube-player");
    player.playItem({
      kind: "track",
      track: { id: "youtube:x1FV6IrjZCY", source: "youtube", title: "Gurenge", artist: "LiSA", fullLength: true, explicit: false },
    });
    const frame = document.querySelector<HTMLIFrameElement>(".youtube-frame")!;
    vi.spyOn(frame.contentWindow!, "postMessage").mockImplementation((message) => { posted.push(String(message)); });
    player.pauseMusic();
    expect(player.getMusicPlayerState().status).toBe("paused");
    const say = (data: unknown) => window.dispatchEvent(new MessageEvent("message", {
      origin: youtube.YOUTUBE_EMBED_ORIGIN, source: frame.contentWindow, data: JSON.stringify(data),
    }));
    say({ event: "onReady" });
    // The embed's autoplay starts it anyway: the player answers with a pause.
    posted.length = 0;
    say({ event: "onStateChange", info: 1 });
    expect(posted.some((message) => message.includes("pauseVideo"))).toBe(true);
    expect(player.getMusicPlayerState().status).toBe("paused");
    player.stopMusic();
  });
  describe("after a song that can't play", () => {
    const broken = () => api.musicStream.mockRejectedValue(new Error("gone"));
    beforeEach(() => {
      vi.useFakeTimers();
    });
    afterEach(() => {
      api.musicStream.mockReset();
      api.musicStream.mockImplementation(async ({ id }: { id: string }) => ({ url: `https://cdn.example/${id}.mp3`, fullLength: true }));
      vi.useRealTimers();
    });

    it("skips to the next song", async () => {
      api.musicStream.mockRejectedValueOnce(new Error("gone"));
      player.playQueue(songs, 0);
      await vi.advanceTimersByTimeAsync(10);
      expect(player.getMusicPlayerState().status).toBe("error");
      await vi.advanceTimersByTimeAsync(2000);
      expect(current()).toBe("audius:2");
    });

    it("stays put when paused before the skip", async () => {
      api.musicStream.mockRejectedValueOnce(new Error("gone"));
      player.playQueue(songs, 0);
      await vi.advanceTimersByTimeAsync(10);
      player.pauseMusic({ ring: false });
      await vi.advanceTimersByTimeAsync(5000);
      expect(current()).toBe("audius:1");
    });

    it("stops after one pass of failures with Repeat all", async () => {
      broken();
      player.cycleRepeat();
      player.playQueue(songs.slice(0, 3), 0);
      await vi.advanceTimersByTimeAsync(30_000);
      // Each song once: 1, 2, 3, then no more.
      expect(api.musicStream.mock.calls.map(([track]) => track.id)).toEqual([
        "audius:1",
        "audius:2",
        "audius:3",
      ]);
      expect(player.getMusicPlayerState().status).toBe("error");
    });

    it("leaves a station off the air on the screen instead of starting another", async () => {
      player.playQueue([station("a"), station("b")], 0);
      await vi.advanceTimersByTimeAsync(10);
      // The stream breaks; a station gets no fresh link to try.
      const { contexts } = (HTMLMediaElement.prototype.play as unknown as { mock: { contexts: HTMLMediaElement[] } }).mock;
      const media = contexts[contexts.length - 1];
      media.dispatchEvent(new Event("error"));
      await vi.advanceTimersByTimeAsync(5000);
      expect(current()).toBe("radio:a");
      expect(player.getMusicPlayerState().status).toBe("error");
    });
  });

  it("has no Next or Previous for a station, even with songs after it", async () => {
    player.playQueue([station("a"), song(1)], 0);
    await flush();
    expect(player.isLive(player.currentItem())).toBe(true);
    expect(player.hasNext()).toBe(false);
    player.next();
    player.previous();
    await flush();
    expect(current()).toBe("radio:a");
  });
});
