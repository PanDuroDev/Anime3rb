# Embedded player sources

Anime3rb treats embedded player pages as a separate playback target. The normal
HTML media element is reserved for direct video, HLS and other supported media
sources; an iframe URL is never assigned to video.src.

## Approved providers

The current allowlist contains only these HTTPS hosts:

- topcinema.media
- web.topcinema.cam
- web10.topcinema.cam
- anafast.org
- bysejikuar.com
- dsvplay.com
- hgcloud.to
- luluvdo.com
- mixdrop.top
- mp4plus.org
- mp5.okhd.site
- play.abyssplayer.com
- rty1.film77.xyz
- streamhls.to
- upzur.com
- vidara.to
- vidmoly.net
- vidoba.org
- vidspeed.org
- vidspeeds.org
- voe.sx

The last group is the set of third-party hosts TopCinema uses for its
`li[data-watch]` servers. They are mapped to the `topcinema` provider.
ArabSeed and Ahwak TV (`see.php`) add their own server hosts, such as
`vidmoly.org`, `playmogo.com`, `1vid.xyz` and `send.now`, and Qissat Eshq adds
`arabhd.onl`, `arabveturk.com`, `extreamnow.org` and `iplayerhls.com`. Its
Dailymotion copies may play only on Dailymotion's own site, so the app
leaves them out. The authoritative
lists are `embedded_player_provider` in Rust and `EMBEDDED_PLAYER_HOSTS` in
the webview.

The YouTube provider plays `www.youtube-nocookie.com` (provider `youtube`), YouTube's
own player, which music uses too.

The Dailymotion provider plays `www.dailymotion.com/video/<id>` (provider
`dailymotion`). Dailymotion embeds its player for paying customers only and
refuses to have this page framed, so it is in no frame-src policy. On Windows
the page is a child window of the app's window, lying under its webview, which
is see-through over the player (`src-tauri/src/episode_page.rs`,
`src/components/player/DailymotionVideo.tsx`): the app's controls work it
through `src/lib/dailymotion-media.ts`, and it comes up above the app's page
for Dailymotion's own buttons, its ads and its cookie notice. Elsewhere it
opens in a window of its own (`src-tauri/android/EpisodePage.kt` on phones).
That window has no app commands. The script `src-tauri/src/episode-page.js`
hides everything but the video and drives it through the page's own player
API. The app asks that script where the episode is and passes its commands on;
the page cannot call the app. Ads and Dailymotion's cookie notice stay, and
links open in the person's browser. Over an ad the script shows how long it has
left. In the frames inside the page, where Windows runs the same script, it
presses the ad's Skip once the ad offers it, and only while the page reports an
ad, and it refuses windows that an ad opens without a click.

Matching is exact. A subdomain, lookalike suffix, non-HTTPS URL, credentialed
URL, non-default port or URL fragment is rejected. The Rust parser marks an
explicitly tagged embed from any other host as unsupported, so it cannot fall
back to direct playback. The frontend repeats the check before rendering an
iframe, and Tauri production and development frame-src policies contain only
the same origins.

Add a provider only after its exact host has been reviewed and added in all
three places: the Rust URL validator, the frontend provider allowlist and both
Tauri CSP policies. Add matching tests in the URL and embedded-player suites.

## Iframe restrictions

Embedded pages use a sandbox with scripts, forms and presentation only. The
sandbox deliberately omits allow-same-origin, popups and top-level navigation.
The iframe also uses referrerPolicy no-referrer; it receives no parent
application token, session data or privileged bridge. The provider's own
controls are responsible for play, pause, seeking, volume and fullscreen.
Anime3rb's native media controls are hidden except for the source/settings menu,
so a user can switch away from a rejected or broken embed.

YouTube is the exception: it refuses a page that doesn't say who it is, so its
frame sends the app's origin as the referrer (`strict-origin-when-cross-origin`)
and has no sandbox. `components/player/YouTubeEmbed.tsx` follows it through the
postMessage channel of YouTube's IFrame API, accepting messages only from that
origin and that exact frame. It starts where the episode was left, saves
progress and moves on to the next episode. A video whose channel only allows it
on YouTube's site gets a button that opens it there.

## Progress reporting and limitations

For providers implementing the Player.js timeupdate event, Anime3rb stores
the reported position as a local progress checkpoint. A sandboxed document
has an opaque null origin, so the message handler checks both that origin and
the exact iframe WindowProxy. The parent sends only a Player.js event-listener
subscription to that window.

This is best-effort progress, not a trusted playback signal. The embedded page
controls the reported time and can spoof it; the message channel is not used
for commands, authentication or any privileged action. Providers that do not
implement the expected Player.js events do not report progress. Playback
controls, seeking, auto-next and detailed buffering state are not available
through this integration; the provider's own player remains in control.

The existing Anime3rb-to-Vid3rb hidden-WebView source capture path is unchanged.
Direct media and HLS sources continue through the existing native player path.
