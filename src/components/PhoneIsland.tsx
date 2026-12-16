import { useEffect, useState } from "react";
import { itemId } from "../lib/music-api";
import { currentItem, useMusicPlayer } from "../lib/music-player";
import { islandState, runIslandCommand } from "../lib/music-island";
import type { IslandCommand } from "../lib/island-protocol";
import { IslandPill } from "./MusicIsland";
import "../styles/island.css";

/**
 * The island on phones: a pill under the front camera with the line being
 * sung, opening to the controls on a tap. It lives inside the app; over other
 * apps Android would need its "display over other apps" permission.
 */
export default function PhoneIsland() {
  const player = useMusicPlayer();
  const item = currentItem(player);
  const id = item ? itemId(item) : null;
  const [dismissed, setDismissed] = useState<string | null>(null);
  // Swiped away for one song only.
  useEffect(() => setDismissed((last) => (last === id ? last : null)), [id]);
  const state = islandState(player);
  if (!state || player.expanded || dismissed === id) return null;
  const send = (command: IslandCommand) => {
    if (command === "dismiss") setDismissed(id);
    else runIslandCommand(command);
  };
  return <IslandPill state={state} stage="island-stage is-phone" send={send} touch />;
}
