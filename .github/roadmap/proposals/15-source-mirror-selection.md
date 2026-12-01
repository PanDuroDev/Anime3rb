# Playback mirror selection

## Implemented behavior

The player now exposes a separate **Mirror** setting only when the provider's source list contains at least two playable HTTPS URLs with the same explicit numeric resolution and different URL hosts.

The mirror identity is the exact host (including a non-default port) from the provider-supplied `src` URL. The UI displays that host as returned. It does not invent server names, derive mirrors from quality labels, or treat two URLs on one host as separate mirrors.

If the provider returns only one host per resolution, unknown resolutions, or multiple quality variants on one host, the Mirror setting remains hidden. The existing Quality setting continues to handle resolution selection.

## Playback and fallback behavior

Mirror selection calls the existing media lifecycle source-selection path with the selected source index. That path captures the current playback position, remembers whether playback was active, and resumes after the replacement media element loads its metadata.

When a manually selected mirror fails, the fallback order tries the other returned hosts for that same resolution first, then continues through the existing platform-aware quality fallback order. During source refresh, returned entries are remapped by quality and known host identity so a provider response that reorders mirrors does not silently swap the selected mirror priority. Existing Premium filtering, media-event guards, and retry behavior remain in place.

## Verification boundaries

The repository's current source contract carries `label`, `res`, `premium`, and `src`; it does not expose a separate server ID or display name. The source host is therefore the only non-guessed identity available to the client, and is used only when distinct hosts are present for the same numeric resolution.

The public episode page could not be retrieved by the inspection environment during this implementation. The behavior is consequently conditional on the actual captured source list: when a live episode does not return multiple hosts for one resolution, no mirror control appears. The app's parser and player do not claim that every episode has multiple mirrors.

## Tests

- Distinct hosts at the same numeric resolution produce mirror options.
- Different resolutions, unknown resolutions, duplicate URLs on one host, Premium entries, malformed URLs, and non-HTTPS URLs do not create mirror choices.
- The selected mirror's same-quality alternatives are ordered ahead of normal quality fallback candidates.
