// Runs in every frame, and does something in one: the YouTube player the app
// opened to work with its own controls (components/player/YouTubeVideo.tsx),
// which it names. YouTube's controls are hidden there, and the app is told so;
// a player that never says it keeps YouTube's controls instead.
if (
  window !== window.top &&
  window.name === "kurogane-youtube" &&
  location.origin === "https://www.youtube-nocookie.com" &&
  location.pathname.startsWith("/embed/")
) {
  const HIDDEN = [
    // The player as YouTube draws it on computers,
    ".ytp-chrome-top", ".ytp-chrome-bottom", ".ytp-chrome-controls", ".ytp-progress-bar-container",
    ".ytp-gradient-top", ".ytp-gradient-bottom", ".ytp-cued-thumbnail-overlay", ".ytp-large-play-button",
    ".ytp-watermark", ".ytp-pause-overlay", ".ytp-pause-overlay-container", ".ytp-endscreen-content",
    ".ytp-ce-element", ".ytp-title", ".ytp-bezel", ".ytp-bezel-text-wrapper", ".ytp-doubletap-ui-legacy",
    ".ytp-popup", ".ytp-settings-menu", ".ytp-contextmenu", ".ytp-tooltip", ".ytp-spinner",
    ".ytp-fullscreen-grid", ".ytp-fullerscreen-edu-button", ".ytp-show-cards-title", "yt-bigboard",
    // and on phones, which newer embeds share.
    "ytm-cued-overlay", ".ytmCuedOverlayHost", "embedded-player-video-details", ".ytmVideoInfoHost",
    "player-top-controls", ".ytwPlayerTopControlsHost", "player-middle-controls", ".ytwPlayerMiddleControlsHost",
    "player-bottom-controls", ".ytwPlayerBottomControlsHost", "yt-progress-bar", ".ytPlayerProgressBarHost",
    "player-fullscreen-controls", ".ytwPlayerFullscreenControlsHost", "player-fullscreen-action-menu",
    ".fullscreen-action-menu", ".fullscreen-controls", ".ytFullscreenVideoRecommendationsHost",
    ".fullscreen-watch-next-entrypoint-wrapper", ".ytmFullscreenRelatedVideosEntryPointViewModelHost",
    "yt-player-seek-overlay", ".ytwPlayerSeekOverlayHost", ".player-controls-background",
    ".player-controls-background-container", ".watch-on-youtube-button-wrapper", ".watch-on-youtube-button",
  ].join(",");

  const tell = (message) => window.parent.postMessage({ kurogane: "youtube", ...message }, "*");
  const player = () => document.getElementById("movie_player");

  // An advertisement keeps YouTube's own buttons, so it can be skipped.
  let ad = false;
  const hide = () => {
    if (!document.documentElement) return;
    let style = document.getElementById("kurogane-youtube");
    if (!style) {
      style = document.createElement("style");
      style.id = "kurogane-youtube";
      (document.head ?? document.documentElement).append(style);
    }
    const rule = ad ? "" : `${HIDDEN} { display: none !important; }`;
    if (style.textContent !== rule) style.textContent = rule;
  };

  // The subtitles on offer, once the player knows them.
  let captions = "";
  const lookForCaptions = () => {
    const list = player()?.getOption?.("captions", "tracklist");
    if (!Array.isArray(list) || !list.length) return;
    const tracks = list.map((track) => ({ language: track.languageCode, label: track.displayName || track.languageName }));
    if (JSON.stringify(tracks) === captions) return;
    captions = JSON.stringify(tracks);
    tell({ captions: tracks });
  };

  let told = false;
  const look = () => {
    const showing = Boolean(player()?.classList.contains("ad-showing"));
    const changed = showing !== ad;
    ad = showing;
    hide();
    if (changed) tell({ ad });
    if (!told && document.getElementById("kurogane-youtube")?.sheet?.cssRules.length) {
      told = true;
      tell({ hidden: true });
    }
    lookForCaptions();
  };
  look();
  document.addEventListener("DOMContentLoaded", look);
  window.setInterval(look, 500);

  // What YouTube's message channel has no way to ask for.
  window.addEventListener("message", (event) => {
    if (event.source !== window.parent || event.data?.kurogane !== "youtube") return;
    const { quality, caption } = event.data;
    if (typeof quality === "string" && /^[a-z]{2,7}\d{0,4}$/.test(quality)) {
      player()?.setPlaybackQualityRange?.(quality, quality);
    }
    if (typeof caption === "string") {
      player()?.setOption?.("captions", "track", caption ? { languageCode: caption } : {});
    }
  });
}
