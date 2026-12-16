import { Icon } from "../components/Icon";

export function AnimeSkeleton() {
  return (
    <div className="anime-page" role="status" aria-label="Loading anime details">
      <section className="anime-head">
        <span className="skeleton-detail-poster" />
        <div className="anime-info">
          <span className="skeleton-heading wide" />
          <span className="skeleton-meta" />
          <span className="skeleton-copy" />
          <span className="skeleton-action" />
        </div>
      </section>
      <section className="episodes">
        <div className="section-head"><span className="skeleton-heading" /></div>
        <div className="ep-grid">
          {Array.from({ length: 8 }, (_, index) => <div className="episode-grid-skeleton" key={index} />)}
        </div>
      </section>
    </div>
  );
}

export function WatchSkeleton({ onBack }: { onBack: () => void }) {
  return (
    <div className="watch-page" role="status" aria-label="Loading episode">
      <div className="watch-bar">
        <button className="ghost back" type="button" onClick={onBack} aria-label="Back" title="Back">
          <Icon name="chevron-right" size={18} />
        </button><span className="skeleton-heading" />
      </div>
      <div className="watch-layout">
        <div className="watch-player-skeleton" />
        <aside className="watch-side">
          <div className="section-head"><span className="skeleton-heading" /></div>
          <div className="side-list">
            {Array.from({ length: 7 }, (_, index) => <div className="episode-skeleton" key={index}><i /><span /></div>)}
          </div>
        </aside>
      </div>
    </div>
  );
}
