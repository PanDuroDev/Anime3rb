import type { MusicHome, MusicSection } from "./music-api";

/* The order Listen Now shows its shelves in. The sources answer in their own
   order; this puts the songs first, the anime shelf right after them, and one
   radio shelf at the end. */

const ORDER = ["top-tracks", "anime-themes", "popular-japan", "trending-audius"];
const NOTES: Record<string, string> = {
  "anime-themes": "Openings and endings from new anime",
};

export type ListenSection = MusicSection & { note?: string };

const rank = (id: string) => {
  const place = ORDER.indexOf(id);
  return place < 0 ? ORDER.length : place;
};

export function listenSections(home: MusicHome): ListenSection[] {
  const heard = new Set<string>();
  const songs = home.sections
    .filter((section) => section.tracks.length > 0)
    .sort((left, right) => rank(left.id) - rank(right.id))
    // A song that charts in two places is shown once, in the first.
    .map((section): ListenSection => ({
      ...section,
      note: NOTES[section.id],
      tracks: section.tracks.filter((track) => !heard.has(track.id) && heard.add(track.id)),
    }))
    .filter((section) => section.tracks.length > 0);

  const radio = home.sections.filter((section) => section.stations.length > 0);
  if (!radio.length) return songs;
  const near = radio.find((section) => section.id === "radio-local");
  const tuned = new Set<string>();
  const stations = [...(near?.stations ?? []), ...radio.filter((section) => section !== near).flatMap((section) => section.stations)]
    .filter((station) => !tuned.has(station.id) && tuned.add(station.id));
  return [...songs, {
    id: "radio",
    title: "Live radio",
    note: !near ? "Popular around the world" : radio.length > 1 ? "Near you first, then popular around the world" : "Stations near you",
    tracks: [],
    stations,
  }];
}
