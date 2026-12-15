import { useEffect, useState } from "react";
import { musicAnimeThemes, type MusicTrack } from "../lib/music-api";
import { Shelf } from "../screens/MusicScreen";

/** The anime's openings and endings from AnimeThemes, shown when there are any. */
export default function AnimeThemes({ title }: { title: string }) {
  const [themes, setThemes] = useState<{ title: string; tracks: MusicTrack[] } | null>(null);
  useEffect(() => {
    let current = true;
    musicAnimeThemes(title).then(
      (tracks) => { if (current) setThemes({ title, tracks }); },
      () => { if (current) setThemes({ title, tracks: [] }); },
    );
    return () => {
      current = false;
    };
  }, [title]);
  if (!themes || themes.title !== title || themes.tracks.length === 0) return null;
  return (
    <section className="anime-themes" aria-labelledby="anime-themes-heading">
      <div className="section-head">
        <h2 id="anime-themes-heading">Openings and endings</h2>
        <span className="count">{themes.tracks.length}</span>
      </div>
      <Shelf items={themes.tracks.map((track) => ({ kind: "track", track }))} />
    </section>
  );
}
