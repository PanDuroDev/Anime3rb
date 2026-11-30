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


/**
 * Only terminal media errors should mark a quality as failed.
 * MEDIA_ERR_ABORTED (1) represents an interrupted fetch, not an unusable source.
 */
export function isFatalMediaError(errorCode: number | null | undefined): boolean {
  return errorCode === 2 || errorCode === 3 || errorCode === 4;
}
