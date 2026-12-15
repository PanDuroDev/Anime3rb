import { expect, it } from "vitest";
import { getAccountStorage } from "./accounts";
import { readLikedItems, readRecentItems } from "./music-library";

const saved = (id: string, source: string) => ({
  item: { kind: "track", track: { id, source, title: id, artist: "A", fullLength: source !== "deezer", explicit: false } },
  savedAt: 1,
});

it("drops songs saved from Deezer, which the app no longer has", () => {
  const list = JSON.stringify([saved("deezer:1", "deezer"), saved("youtube:x1FV6IrjZCY", "youtube"), saved("audius:a1", "audius")]);
  getAccountStorage().setItem("music-recent", list);
  getAccountStorage().setItem("music-liked", list);
  const ids = (items: ReturnType<typeof readRecentItems>) =>
    items.map(({ item }) => (item.kind === "track" ? item.track.id : item.station.id));
  expect(ids(readRecentItems())).toEqual(["youtube:x1FV6IrjZCY", "audius:a1"]);
  expect(ids(readLikedItems())).toEqual(["youtube:x1FV6IrjZCY", "audius:a1"]);
  getAccountStorage().removeItem("music-recent");
  getAccountStorage().removeItem("music-liked");
});
