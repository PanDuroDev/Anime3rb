import { useEffect, type RefObject } from "react";

const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** Everything in `root` that Tab stops at, in order. */
export function focusable(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((element) => !element.closest("[hidden]"));
}

/** Keeps Tab inside `root`: past its last control comes its first, and the other way round. */
export function keepTabInside(event: KeyboardEvent, root: HTMLElement | null) {
  if (event.key !== "Tab" || !root) return;
  const stops = focusable(root);
  if (!stops.length) {
    event.preventDefault();
    root.focus();
    return;
  }
  const [from, to] = event.shiftKey ? [stops[0], stops[stops.length - 1]] : [stops[stops.length - 1], stops[0]];
  if (document.activeElement !== from && root.contains(document.activeElement)) return;
  event.preventDefault();
  to.focus();
}

/** Calls `onOutside` for a press anywhere but on `inside`, while `open`. */
export function usePressOutside(open: boolean, inside: readonly RefObject<HTMLElement | null>[], onOutside: () => void) {
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      const { target } = event;
      if (target instanceof Node && !inside.some((box) => box.current?.contains(target))) onOutside();
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps -- refs and setters, which don't change
}

/**
 * A menu under the button that opens it. Its first item is focused, the arrow
 * keys, Home and End move between items, and Escape closes it and returns to
 * the button. Tab or a press elsewhere closes it too.
 */
export function useMenu(open: boolean, menu: RefObject<HTMLElement | null>, button: RefObject<HTMLElement | null>, close: () => void) {
  usePressOutside(open, [menu, button], close);
  useEffect(() => {
    if (!open) return;
    const items = () => [...(menu.current?.querySelectorAll<HTMLElement>('[role="menuitem"]:not([disabled])') ?? [])];
    items()[0]?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Tab") {
        close();
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        close();
        button.current?.focus();
        return;
      }
      const all = items();
      const index = all.indexOf(document.activeElement as HTMLElement);
      const next = event.key === "ArrowDown" ? all[(index + 1) % all.length]
        : event.key === "ArrowUp" ? all[(index - 1 + all.length) % all.length]
        : event.key === "Home" ? all[0]
        : event.key === "End" ? all[all.length - 1]
        : undefined;
      if (!next) return;
      event.preventDefault();
      next.focus();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps -- refs and setters, which don't change
}
