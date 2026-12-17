import { useEffect, useState } from "react";
import { musicAnimeThemes, type MusicTrack } from "../../lib/music-api";
import { Shelf, trackItems } from "./MusicLists";
import { SectionHead } from "../../ui/Heading";
import { ScrollerContext, ShelfArrows, useShelfScroller } from "../../ui/Shelf";

/** The anime's openings and endings from AnimeThemes, shown when there are any. */
export default function AnimeThemes({ title }: { title: string }) {
  const [themes, setThemes] = useState<{ title: string; tracks: MusicTrack[] } | null>(null);
  const { scroller, edges, page } = useShelfScroller();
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
      <SectionHead id="anime-themes-heading" title="Openings and endings" count={themes.tracks.length}>
        <div className="music-section-actions">
          <ShelfArrows title="Openings and endings" edges={edges} page={page} />
        </div>
      </SectionHead>
      <ScrollerContext.Provider value={scroller}>
        <Shelf items={trackItems(themes.tracks)} />
      </ScrollerContext.Provider>
    </section>
  );
}
