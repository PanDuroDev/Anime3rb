import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent as ReactMouseEvent } from "react";
import { createPortal } from "react-dom";
import { Icon, type IconName } from "./Icon";
import { exits } from "../lib/motion";

export type ContextMenuItem = {
  label: string;
  icon: IconName;
  onSelect: () => void;
  /** Leaves the menu up, for an item that changes what the menu shows. */
  keepOpen?: boolean;
};

export type ContextMenuPoint = { x: number; y: number };

const MARGIN = 8;

/** The press point of a contextmenu event; keyboard menu keys report 0,0, so they use the element's centre. */
export function contextMenuPoint(event: ReactMouseEvent): ContextMenuPoint {
  if (event.clientX !== 0 || event.clientY !== 0) return { x: event.clientX, y: event.clientY };
  const box = event.currentTarget.getBoundingClientRect();
  return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
}

/**
 * The app's own right-click / long-press menu, used instead of the WebView's.
 * It opens at the press point and flips to stay on screen. Pressing outside
 * it, scrolling, resizing or Escape closes it; the outside press only closes
 * it and never reaches the page.
 */
export function ContextMenu({
  x,
  y,
  label,
  title,
  note,
  items,
  focusItem,
  onClose,
}: {
  x: number;
  y: number;
  /** Accessible name of the menu. */
  label: string;
  /** Optional heading shown above the items. */
  title?: string;
  /** A line of text above the items, such as what is loading or what failed. */
  note?: string;
  items: ContextMenuItem[];
  /** The label of the item to focus, such as a confirm step's first choice; focused again when it changes. */
  focusItem?: string;
  onClose: () => void;
}) {
  const menu = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<{ left: number; top: number; origin: string } | null>(null);
  // Once placed: a hidden menu can't take focus.
  const placed = place !== null;
  useEffect(() => {
    if (!focusItem || !placed) return;
    const index = items.findIndex((item) => item.label === focusItem);
    if (index >= 0) menu.current?.querySelectorAll<HTMLElement>('[role="menuitem"]')[index]?.focus();
  }, [focusItem, placed]); // eslint-disable-line react-hooks/exhaustive-deps -- only when the item to focus changes

  useLayoutEffect(() => {
    const box = menu.current;
    if (!box) return;
    const width = box.offsetWidth;
    const height = box.offsetHeight;
    const openLeft = x + width + MARGIN > window.innerWidth;
    const openUp = y + height + MARGIN > window.innerHeight;
    const clamp = (value: number, max: number) => Math.max(MARGIN, Math.min(value, max - MARGIN));
    setPlace({
      left: clamp(openLeft ? x - width : x, window.innerWidth - width),
      top: clamp(openUp ? y - height : y, window.innerHeight - height),
      origin: `${openUp ? "bottom" : "top"} ${openLeft ? "right" : "left"}`,
    });
  }, [x, y, note, items.length]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); onClose(); }
    };
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("resize", onClose);
    window.addEventListener("scroll", onClose, true);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("resize", onClose);
      window.removeEventListener("scroll", onClose, true);
    };
  }, [onClose]);

  return createPortal(
    <div
      ref={exits.context}
      className="card-menu-layer"
      data-tauri-drag-region="false"
      onPointerDown={(event) => {
        event.stopPropagation();
        if (event.target === event.currentTarget) { event.preventDefault(); onClose(); }
      }}
      onClick={(event) => event.stopPropagation()}
      onContextMenu={(event) => { event.preventDefault(); event.stopPropagation(); if (event.target === event.currentTarget) onClose(); }}
    >
      <div
        ref={menu}
        className="card-context-menu"
        role="menu"
        aria-label={label}
        style={place
          ? { left: place.left, top: place.top, transformOrigin: place.origin }
          : { left: x, top: y, visibility: "hidden" }}
      >
        {title && <p className="card-context-title" dir="auto" aria-hidden="true">{title}</p>}
        {note && <p className="card-context-note" role="status">{note}</p>}
        {items.map((item) => (
          <button key={item.label} type="button" role="menuitem" onClick={() => { if (!item.keepOpen) onClose(); item.onSelect(); }}>
            <span>{item.label}</span>
            <Icon name={item.icon} size={16} />
          </button>
        ))}
      </div>
    </div>,
    document.body,
  );
}
