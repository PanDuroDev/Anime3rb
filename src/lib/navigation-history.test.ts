import { describe, expect, it } from "vitest";
import {
  backNavigation,
  canGoBack,
  createNavigationHistory,
  currentNavigation,
  pushNavigation,
  replaceNavigation,
} from "./navigation-history";

type Destination =
  | { kind: "home" }
  | { kind: "search"; query: string }
  | { kind: "browse"; page: number }
  | { kind: "anime"; url: string }
  | { kind: "watch"; url: string; episode: number };

describe("navigation history", () => {
  it("keeps one root destination and treats root Back as a no-op", () => {
    const history = createNavigationHistory<Destination>({ kind: "home" });

    expect(currentNavigation(history)).toEqual({ kind: "home" });
    expect(canGoBack(history)).toBe(false);
    expect(backNavigation(history)).toBe(history);
  });

  it("restores nested destinations in reverse navigation order", () => {
    let history = createNavigationHistory<Destination>({ kind: "home" });
    history = pushNavigation(history, { kind: "search", query: "Frieren" });
    history = pushNavigation(history, { kind: "anime", url: "/titles/frieren" });
    history = pushNavigation(history, { kind: "watch", url: "/titles/frieren", episode: 3 });

    history = backNavigation(history);
    expect(currentNavigation(history)).toEqual({ kind: "anime", url: "/titles/frieren" });

    history = backNavigation(history);
    expect(currentNavigation(history)).toEqual({ kind: "search", query: "Frieren" });

    history = backNavigation(history);
    expect(currentNavigation(history)).toEqual({ kind: "home" });
  });

  it("replaces pagination and episode changes without growing the stack", () => {
    let history = createNavigationHistory<Destination>({ kind: "home" });
    history = pushNavigation(history, { kind: "browse", page: 1 });
    history = replaceNavigation(history, { kind: "browse", page: 8 });

    expect(history.entries).toHaveLength(2);
    expect(currentNavigation(history)).toEqual({ kind: "browse", page: 8 });

    history = pushNavigation(history, { kind: "watch", url: "/titles/a", episode: 1 });
    history = replaceNavigation(history, { kind: "watch", url: "/titles/a", episode: 2 });
    expect(history.entries).toHaveLength(3);
    expect(currentNavigation(history)).toEqual({
      kind: "watch",
      url: "/titles/a",
      episode: 2,
    });
  });

  it("ignores an identical current destination instead of creating duplicate entries", () => {
    const root = createNavigationHistory<Destination>({ kind: "home" });
    const pushed = pushNavigation(root, { kind: "home" });
    expect(pushed).toBe(root);

    const search = pushNavigation(root, { kind: "search", query: "One Piece" });
    expect(pushNavigation(search, { kind: "search", query: "One Piece" })).toBe(search);
  });

  it("discards stale forward entries when pushing after Back", () => {
    let history = createNavigationHistory<Destination>({ kind: "home" });
    history = pushNavigation(history, { kind: "search", query: "A" });
    history = pushNavigation(history, { kind: "anime", url: "/titles/a" });
    history = backNavigation(history);

    history = pushNavigation(history, { kind: "browse", page: 4 });

    expect(history.entries).toEqual([
      { kind: "home" },
      { kind: "search", query: "A" },
      { kind: "browse", page: 4 },
    ]);
    expect(history.index).toBe(2);
  });
});
