const PLAYER_FULLSCREEN_ATTRIBUTE = "data-anime3rb-player-fullscreen";

/**
 * Lock the document scrollbars while the desktop player owns the full window.
 * Attributes keep this independent from other features that manage inline styles.
 */
export function setPlayerFullscreenScrollLock(active: boolean): void {
  const targets = [document.documentElement, document.body];

  for (const target of targets) {
    if (active) target.setAttribute(PLAYER_FULLSCREEN_ATTRIBUTE, "");
    else target.removeAttribute(PLAYER_FULLSCREEN_ATTRIBUTE);
  }
}
