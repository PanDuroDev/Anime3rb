# Tauri Content Security Policy

## Resolution

The application enables a production Content Security Policy in
`src-tauri/tauri.conf.json`. The policy separates bundled frontend resources,
direct browser media, and Tauri's native IPC transport.

## Runtime source inventory

| Directive | Allowed sources | Reason |
| --- | --- | --- |
| `default-src` | `'self'` | Bundled application resources use the local Tauri origin. |
| `script-src` | `'self'` | The frontend ships local scripts only. No remote script host, inline script or eval exception is enabled. |
| `style-src` | `'self'` | Production styles are bundled with the application. |
| `style-src-attr` | `'unsafe-inline'` | React uses runtime style attributes for seek/progress positions, volume state and thumbnail sprite cropping. The exception is limited to style attributes; inline style elements and scripts remain disallowed in production. |
| `img-src` | `'self'`, `data:`, Kitsu, TVDB, TMDB, AniDB, Nogitsu and the Vid3rb thumbnail host | Episode artwork is loaded directly from the provider hosts validated in Rust. Player posters and sprite sheets use `thumbnails.vid3rb.com`. Catalogue posters are fetched by Rust and returned as data URLs. |
| `media-src` | `'self'`, `https:` | Rust validates each player source as HTTPS and rejects credentials, non-default ports, URL fragments, IP-literal hosts and local/private-name suffixes. Accepted video sources may use provider-specific CDN hostnames, so a hostname-by-hostname list would break supported streams when providers change CDN domains. The HTTPS scheme is the necessary exception; plain HTTP and wildcard sources are not allowed. |
| `connect-src` | `'self'`, `ipc:`, `http://ipc.localhost` | The frontend communicates with Rust through Tauri IPC. Provider API, image proxy and thumbnail VTT requests run in Rust, not through browser fetch/XHR. |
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

`scripts/test-csp.mjs` checks the exact production source lists, verifies the media
scheme exception, rejects HTTP/wildcard sources, and keeps Vite-only allowances inside
`devCsp`. The Windows and Android CI jobs execute this check before building.

## Runtime validation still required

Build-time checks do not prove that every upstream host behaves as expected at runtime.
After CI, verify on Windows and Android with representative content:
- Home/catalogue posters and episode artwork.
- Player poster and hover-preview sprite loading.
- Video playback from both `video.vid3rb.com` and another valid HTTPS provider CDN.
- Tauri IPC-backed home, search, catalogue, episode and skip requests.
- Desktop updater check/download behavior.

Inspect WebView CSP console violations during those checks. If an image provider changes
its host, add only the exact required origin to `img-src` and the automated allowlist
test. Do not broaden image, script or connection directives to work around a violation.
