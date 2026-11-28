# Tauri Content Security Policy

## Resolution

The application now enables a production Content Security Policy in
`src-tauri/tauri.conf.json`. The policy is based on the current frontend and Rust
request paths rather than allowing every HTTPS origin.

## Runtime source inventory

| Directive | Allowed sources | Reason |
| --- | --- | --- |
| `default-src` | `'self'` | Bundled application resources use the local Tauri origin. |
| `script-src` | `'self'` | The frontend ships local scripts only. Tauri adds the required hashes/nonces to bundled assets at build time. No remote script host or unsafe script execution is enabled. |
| `style-src` | `'self'` | Production styles are bundled with the application. |
| `style-src-attr` | `'unsafe-inline'` | React uses runtime style attributes for seek/progress positions, volume state and thumbnail sprite cropping. The exception is limited to style attributes; inline scripts and inline style elements remain disallowed in production. |
| `img-src` | `'self'`, `data:`, Kitsu, TVDB, TMDB, AniDB, Nogitsu and the Vid3rb thumbnail host | Episode artwork is loaded directly from the provider hosts validated in Rust. Player posters and sprite sheets use `thumbnails.vid3rb.com`. Catalogue posters are fetched by Rust and returned as data URLs. |
| `media-src` | `'self'`, `https://video.vid3rb.com` | The player assigns the signed Vid3rb stream URL directly to its video element. |
| `connect-src` | `'self'`, `ipc:`, `http://ipc.localhost` | The frontend communicates with Rust through Tauri IPC. Provider API requests and image/VTT proxy requests run in Rust, not through browser fetch/XHR. |
| `font-src` | `'self'`, `data:` | Bundled/local fonts and data-encoded fonts only. |
| `object-src`, `frame-src` | `'none'` | The application does not embed plugins or frames. |
| `base-uri`, `form-action` | `'self'` | Prevents foreign base URLs and form submissions. |

The image allowlist is explicit:
- `media.kitsu.app` and `media.kitsu.io`
- `artworks.thetvdb.com`
- `image.tmdb.org`
- `cdn.anidb.net`
- `cdn.nogitsu.com`
- `thumbnails.vid3rb.com`

The application does not enable Tauri's filesystem asset protocol and does not use
`convertFileSrc`, so `asset:` and `http://asset.localhost` are not granted.
Updater downloads are performed by the native Tauri updater plugin, outside the
frontend WebView's CSP. Rust-side requests to Anime3rb, AniList, AniZip, AniFillerPedia,
FillerLists and Nogitsu therefore do not need to be added to `connect-src`.

## Development policy

A separate `devCsp` keeps the production policy strict while allowing Vite's
development-only WebSocket HMR connection (`ws:`) and injected development styles.
The production policy does not contain this WebSocket allowance or the development
inline-style exception. No `unsafe-eval` exception is added.

## Automated validation

`scripts/test-csp.mjs` checks that:
- CSP is enabled and the essential Tauri IPC sources are present.
- Image and media sources remain limited to the inventory above.
- Production scripts do not permit `'unsafe-inline'` or `'unsafe-eval'`.
- Inline styles are allowed only for attributes in production.
- Development HMR allowances remain in `devCsp`, not the production policy.

The Windows and Android CI jobs execute this check before building.

## Runtime validation still required

Build-time checks cannot prove that every upstream host behaves as expected at runtime.
After CI, verify on Windows and Android with representative content:
- Home/catalogue posters and episode artwork.
- Player poster and hover-preview sprite loading.
- Video playback from a signed `video.vid3rb.com` stream.
- Tauri IPC-backed home, search, catalogue, episode and skip requests.
- Desktop updater check/download behavior.

Inspect WebView CSP console violations during those checks. If a provider changes its
host, add only the exact required origin to the relevant directive and add it to the
automated allowlist test; do not replace the allowlist with a wildcard.
