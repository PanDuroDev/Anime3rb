/*
 * The video on the screen. While there is one, the keyboard's media keys and
 * the system's controls are its own: they used to start a song over it.
 */
export type ScreenPlayer = {
  play: () => void;
  pause: () => void;
  seekBy?: (seconds: number) => void;
  next?: () => void;
};

let player: ScreenPlayer | null = null;
const closed = new Set<() => void>();

export const screenPlayer = () => player;

export function setScreenPlayer(next: ScreenPlayer): () => void {
  player = next;
  return () => {
    if (player !== next) return;
    player = null;
    closed.forEach((listener) => listener());
  };
}

export function onScreenPlayerClosed(listener: () => void): () => void {
  closed.add(listener);
  return () => { closed.delete(listener); };
}
