import { createContext, useCallback, useEffect, useRef, useState } from "react";
import { glideBy, useDragScroll } from "../lib/use-drag-scroll";
import { ArrowPair } from "./Button";

type Scroller = { ref: (node: HTMLElement | null) => void; onScroll: () => void };

/** A section's sideways list registers here, so the section's header can page it with arrows. */
export const ScrollerContext = createContext<Scroller | null>(null);

/**
 * A row that scrolls sideways, by dragging it or with its arrows. `content`
 * is what the row shows: the arrows are worked out again when it changes.
 */
export function useShelfScroller(content?: unknown) {
  const [node, setNode] = useState<HTMLElement | null>(null);
  const box = useRef<HTMLElement | null>(null);
  box.current = node;
  const [edges, setEdges] = useState({ start: true, end: true });
  useDragScroll(box, Boolean(node));
  const measure = useCallback(() => {
    const element = box.current;
    if (!element) return;
    // RTL scrolls with negative offsets.
    const offset = Math.abs(element.scrollLeft);
    const start = offset <= 4;
    const end = offset + element.clientWidth >= element.scrollWidth - 4;
    setEdges((current) => (current.start === start && current.end === end ? current : { start, end }));
  }, []);
  useEffect(() => {
    if (!node) return;
    measure();
    const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(measure) : null;
    observer?.observe(node);
    for (const child of Array.from(node.children)) observer?.observe(child);
    window.addEventListener("resize", measure);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [node, measure, content]);
  const page = (direction: number) => {
    const element = box.current;
    if (!element) return;
    const rtl = getComputedStyle(element).direction === "rtl";
    glideBy(element, direction * (rtl ? -1 : 1) * element.clientWidth * 0.9);
  };
  const scroller: Scroller = { ref: setNode, onScroll: measure };
  return { scroller, edges, page, active: Boolean(node) };
}

/** A shelf's two arrows. They go away when everything fits, unless `always`. */
export function ShelfArrows({ title, edges, page, always = false }: {
  title: string;
  edges: { start: boolean; end: boolean };
  page: (direction: number) => void;
  always?: boolean;
}) {
  if (!always && edges.start && edges.end) return null;
  return (
    <ArrowPair
      label={`Scroll ${title} shelf`}
      back={{ label: `Scroll ${title} left`, disabled: edges.start, onClick: () => page(-1) }}
      forward={{ label: `Scroll ${title} right`, disabled: edges.end, onClick: () => page(1) }}
    />
  );
}
