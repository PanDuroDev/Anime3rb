import type { ReactNode } from "react";

/** The title of a library page, with how much is in it. */
export function PageHeader({ id, title, count, className = "" }: { id: string; title: string; count?: ReactNode; className?: string }) {
  return (
    <header className={`${className} library-section-head`.trim()}>
      <div className="library-heading-copy">
        <h1 id={id}>{title}</h1>
      </div>
      {count && <span className="count library-count" aria-live="polite" aria-atomic="true">{count}</span>}
    </header>
  );
}

/** The title of a section of a page, with its number of items and its controls. */
export function SectionHead({ id, title, count, children }: { id?: string; title: ReactNode; count?: ReactNode; children?: ReactNode }) {
  return (
    <div className="section-head">
      <h2 id={id}>{title}</h2>
      {count != null && count !== "" && <span className="count">{count}</span>}
      {children}
    </div>
  );
}
