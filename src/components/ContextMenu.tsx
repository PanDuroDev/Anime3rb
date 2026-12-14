import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent as ReactMouseEvent } from "react";
import { createPortal } from "react-dom";
import { Icon } from "./Icon";

export type ContextMenuItem = {
  label: string;
  icon: string;
  onSelect: () => void;
};

export type ContextMenuPoint = { x: number; y: number };

const MARGIN = 8;
/** Space kept clear of the blur around the window buttons. */
const WINDOW_CONTROLS_PAD = 6;

/**
 * A clip-path that leaves a hole over the window buttons, so the menu's
 * blur and dim skip them (as under the account menu) and they stay usable.
 */
function windowControlsHole(): string | undefined {
  const controls = document.querySelector<HTMLElement>(".window-controls");
  const box = controls?.getBoundingClientRect();
  if (!box || box.width === 0 || box.height === 0) return undefined;
  const x1 = Math.max(0, box.left - WINDOW_CONTROLS_PAD);
  const y1 = Math.max(0, box.top - WINDOW_CONTROLS_PAD);
  const x2 = box.right + WINDOW_CONTROLS_PAD;
  const y2 = box.bottom + WINDOW_CONTROLS_PAD;
  return `polygon(evenodd, 0 0, 100% 0, 100% 100%, 0 100%, 0 0, ${x1}px ${y1}px, ${x2}px ${y1}px, ${x2}px ${y2}px, ${x1}px ${y2}px, ${x1}px ${y1}px)`;
}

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
export default function ContextMenu({
  x,
  y,
  label,
  title,
  items,
  onClose,
}: {
  x: number;
  y: number;
  /** Accessible name of the menu. */
  label: string;
  /** Optional heading shown above the items. */
  title?: string;
  items: ContextMenuItem[];
  onClose: () => void;
}) {
  const menu = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<{ left: number; top: number; origin: string } | null>(null);
  const [hole] = useState(windowControlsHole);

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
  }, [x, y]);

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
      className="card-menu-layer"
      data-tauri-drag-region="false"
      style={hole ? { clipPath: hole } : undefined}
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
        {items.map((item) => (
          <button key={item.label} type="button" role="menuitem" onClick={() => { onClose(); item.onSelect(); }}>
            <span>{item.label}</span>
            <Icon name={item.icon} size={16} />
          </button>
        ))}
      </div>
    </div>,
    document.body,
  );
}
