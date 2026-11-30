export type MediaSourceEventNode = {
  src: string;
  currentSrc: string;
};

/**
 * Media events do not identify the resource load that created them. Require both
 * the active element identity and its selected URL before handling an event.
 */
export function isCurrentMediaSourceEvent(
  activeNode: MediaSourceEventNode | null,
  eventNode: MediaSourceEventNode,
  expectedSrc: string,
  requireSelected = false,
): boolean {
  if (activeNode !== eventNode || !expectedSrc || eventNode.src !== expectedSrc) {
    return false;
  }

  return Boolean(eventNode.currentSrc) || !requireSelected;
}
