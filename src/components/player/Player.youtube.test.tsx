import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import { writeYouTubeControlsPreference } from "../../lib/youtube-controls";
import Player from "./Player";

const ORIGIN = "https://www.youtube-nocookie.com";
const url = "https://www.youtube.com/watch?v=cZeO_M8GL9A&list=PLg-BQoKldIxZpNKUPWnuVUcfpcNuZRK49";
const title = "Hercai, episode 1";

vi.mock("../../lib/api", async (original) => ({
  ...await original<typeof import("../../lib/api")>(),
  skips: vi.fn(() => Promise.resolve({ ranges: [], autoRanges: [] })),
  episode: vi.fn(() => Promise.resolve({
    sources: [{
      label: "YouTube", res: null, premium: false, src: `${ORIGIN}/embed/cZeO_M8GL9A`,
      providerId: "youtube", serverId: "www.youtube-nocookie.com", serverName: "YouTube",
      target: { type: "embed", provider: "youtube", url: `${ORIGIN}/embed/cZeO_M8GL9A` },
    }],
    poster: "", thumbs: "",
  })),
}));

async function open() {
  const onNext = vi.fn();
  render(
    <Player
      url={url} animeName="Hercai" animeImage="" episode={{ number: 1, name: "Episode 1", url }}
      next={{ number: 2, name: "Episode 2", url: `${url}&2` }} onNext={onNext} onProgressSaved={vi.fn()}
    />,
  );
  const frame = await screen.findByTitle(title) as HTMLIFrameElement;
  const source = frame.contentWindow!;
  const postMessage = vi.fn();
  Object.defineProperty(source, "postMessage", { configurable: true, value: postMessage });
  const say = (data: unknown) => act(() => {
    window.dispatchEvent(new MessageEvent("message", { origin: ORIGIN, source, data }));
  });
  const commands = () => postMessage.mock.calls.map(([sent]) => typeof sent === "string" ? JSON.parse(sent).func : sent);
  // The iframe appears before YouTubeVideo's passive effect installs its
  // message listener. Wait for the listener's first poll before sending events.
  await waitFor(() => expect(postMessage).toHaveBeenCalled());
  const ready = () => {
    say({ kurogane: "youtube", hidden: true });
    say(JSON.stringify({ event: "initialDelivery", info: { duration: 2663, currentTime: 0, playerState: 5 } }));
  };
  return { frame, say, commands, ready, onNext };
}

beforeEach(() => {
  localStorage.clear();
  writeYouTubeControlsPreference(true);
});

it("keeps YouTube's controls unless the setting is on", async () => {
  writeYouTubeControlsPreference(false);
  const { frame } = await open();
  expect(new URL(frame.src).searchParams.get("controls")).toBeNull();
  expect(document.querySelector(".player")!.classList.contains("is-embedded")).toBe(true);
});

it("plays, shows the time and pauses with the app's controls", async () => {
  const user = userEvent.setup();
  const { frame, say, commands, ready } = await open();
  expect(new URL(frame.src).searchParams.get("controls")).toBe("0");
  expect(frame.name).toBe("kurogane-youtube");
  ready();
  await user.click(screen.getAllByRole("button", { name: "Play" })[0]!);
  expect(commands()).toContain("playVideo");
  say(JSON.stringify({ event: "onStateChange", info: 1 }));
  say(JSON.stringify({ event: "infoDelivery", info: { currentTime: 65, availableQualityLevels: ["hd1080", "large", "auto"] } }));
  expect(document.querySelector(".controls .time")!.textContent).toContain("1:05");
  await user.keyboard("{ArrowRight}");
  expect(commands()).toContain("seekTo");
  await user.click(screen.getByRole("button", { name: "Settings" }));
  await user.click(screen.getByRole("button", { name: "Open quality settings" }));
  await user.click(screen.getByRole("button", { name: "Set quality 1080p" }));
  expect(commands()).toContainEqual({ kurogane: "youtube", quality: "hd1080" });
  await user.click(screen.getAllByRole("button", { name: "Pause" })[0]!);
  await waitFor(() => expect(commands()).toContain("pauseVideo"));
});

it("goes back to YouTube's controls when its player has a problem", async () => {
  const { say } = await open();
  say(JSON.stringify({ event: "onError", info: 150 }));
  const frame = screen.getByTitle(title) as HTMLIFrameElement;
  expect(new URL(frame.src).searchParams.get("controls")).toBeNull();
});

// Last: the answer is kept for as long as the app is open.
it("goes back to YouTube's controls when they cannot be hidden", async () => {
  const { say } = await open();
  vi.useFakeTimers();
  say(JSON.stringify({ event: "onReady" }));
  act(() => { vi.advanceTimersByTime(5100); });
  vi.useRealTimers();
  const frame = screen.getByTitle(title) as HTMLIFrameElement;
  expect(new URL(frame.src).searchParams.get("controls")).toBeNull();
});
