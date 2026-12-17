import type { ReactNode } from "react";

/** A card's picture with its name over the bottom of it. */
export function Poster({ art, name, badge, subtitle, percent = 0 }: {
  art: ReactNode;
  name: string;
  /** A short label before the name: the episode, or a place in a chart. */
  badge?: ReactNode;
  subtitle?: string;
  /** How much was watched. */
  percent?: number;
}) {
  return (
    <span className="poster">
      {art}
      <span className="poster-caption">
        {badge && <span className="badge">{badge}</span>}
        <span className="card-name" dir="auto" title={name}>{name}</span>
        {subtitle !== undefined && <span className="music-tile-subtitle" dir="auto">{subtitle}</span>}
      </span>
      {percent > 0 && <span className="pbar"><i style={{ width: `${percent}%` }} /></span>}
    </span>
  );
}

export function ProgressBar({ label, percent }: { label: string; percent: number }) {
  return (
    <span className="history-progress" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}>
      <i style={{ width: `${percent}%` }} />
    </span>
  );
}
