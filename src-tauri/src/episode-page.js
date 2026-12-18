/*
 * Runs in Dailymotion's page of an episode, inside the app's window or in a
 * window of its own (episode_page.rs; EpisodePage.kt on Android). The page
 * cannot call the app: the app calls `__kuroganePage.poll(wish)` a few times a
 * second, and the answer says where the episode is. `__kuroganePage.run()`
 * passes on what the app's controls ask.
 *
 * The video fills the page and the rest of it is hidden. Dailymotion's player
 * stays what it is and is driven through its own page API
 * (`dailymotion.getPlayer()`). With `wish.controls` its buttons make way for
 * the app's: the app's player over the page (`wish.inside`), or buttons this
 * script draws (`wish.bar`). During ads, and whenever anything is not as
 * expected, Dailymotion's stay; a count of the ad's time left shows over them.
 *
 * In the frames inside the page (Dailymotion's player and its ads), where the
 * page cannot reach: a window an ad opens without a click is refused, and an
 * ad's Skip is pressed as soon as the ad offers it.
 */
(() => {
  if (window.top !== window) {
    frame();
    return;
  }
  if (location.hostname !== "www.dailymotion.com" || window.__kuroganePage) return;

  const PLAYER_LIMIT_MS = 20_000;
  const IDLE_MS = 3_000;
  const STEP_S = 10;

  const CSS = `
    :root[data-kurogane], :root[data-kurogane] body { overflow: hidden !important; background: #000 !important; }
    :root[data-kurogane] body * { visibility: hidden !important; }
    :root[data-kurogane] #player-wrapper {
      position: fixed !important; inset: 0 !important; z-index: 2147483000 !important;
      width: 100vw !important; height: 100vh !important; max-width: none !important; max-height: none !important;
      margin: 0 !important; padding: 0 !important; transform: none !important; background: #000 !important;
    }
    :root[data-kurogane] #player-wrapper :is(#player-embed-script-wrapper, .dailymotion-player-root, .dailymotion-player-wrapper, .dailymotion-player) {
      position: absolute !important; inset: 0 !important; width: 100% !important; height: 100% !important;
      max-width: none !important; max-height: none !important; margin: 0 !important; padding: 0 !important; border-radius: 0 !important;
    }
    :root[data-kurogane] :is(#player-wrapper, [class*="CookiePopup__"], [role="dialog"], [role="alertdialog"], #didomi-host, #kurogane-controls),
    :root[data-kurogane] :is(#player-wrapper, [class*="CookiePopup__"], [role="dialog"], [role="alertdialog"], #didomi-host, #kurogane-controls) * {
      visibility: visible !important; pointer-events: auto !important;
    }
    :root[data-kurogane] :is([class*="CookiePopup__"], [role="dialog"], [role="alertdialog"], #didomi-host) { z-index: 2147483600 !important; }

    #kurogane-controls {
      position: fixed; inset: 0; z-index: 2147483100; display: flex; flex-direction: column; justify-content: space-between;
      color: #fff; font: 500 14px/1.4 system-ui, sans-serif; direction: ltr; user-select: none; touch-action: manipulation;
    }
    #kurogane-controls[hidden] { display: none; }
    #kurogane-controls.is-idle { cursor: none; }
    #kurogane-controls > div { transition: opacity .2s; }
    #kurogane-controls.is-idle > div { opacity: 0; pointer-events: none !important; }
    #kurogane-controls .top { display: flex; gap: 12px; align-items: center; padding: 16px 20px 40px; background: linear-gradient(#000b, #0000); }
    #kurogane-controls .title { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 16px; font-weight: 600; }
    #kurogane-controls .bottom { padding: 40px 20px 16px; background: linear-gradient(#0000, #000c); }
    #kurogane-controls .row { display: flex; gap: 6px; align-items: center; }
    #kurogane-controls .space { flex: 1; }
    #kurogane-controls .time { margin: 0 8px; font-variant-numeric: tabular-nums; white-space: nowrap; }
    #kurogane-controls :is(button, select) {
      height: 40px; min-width: 40px; padding: 0 8px; border: 0; border-radius: 10px; background: #0000; color: inherit; font: inherit; cursor: pointer;
    }
    #kurogane-controls select { appearance: none; text-align: center; }
    #kurogane-controls option { color: #fff; background: #1c1c1e; }
    #kurogane-controls :is(button, select):hover { background: #fff2; }
    #kurogane-ad {
      position: fixed; top: 12px; right: 12px; z-index: 2147483200; padding: 6px 12px; border-radius: 999px; pointer-events: none;
      color: #fff; background: #000b; font: 600 13px/1.4 system-ui, sans-serif; font-variant-numeric: tabular-nums; direction: ltr;
    }
    #kurogane-ad[hidden] { display: none; }
    #kurogane-controls :is(button, select, input):focus-visible { outline: 2px solid #fff; outline-offset: 2px; }
    #kurogane-controls svg { display: block; width: 24px; height: 24px; margin: auto; fill: currentColor; }
    #kurogane-controls input { accent-color: #fff; cursor: pointer; }
    #kurogane-controls .seek { display: block; width: 100%; height: 20px; margin: 0 0 6px; }
    #kurogane-controls .volume { width: 90px; }
    @media (max-width: 560px) { #kurogane-controls .volume { display: none; } #kurogane-controls .row { gap: 0; } }
  `;

  const ICONS = {
    play: "M8 5v14l11-7z",
    pause: "M6 5h4v14H6zM14 5h4v14h-4z",
    back: "M11 18V6l-8.500 6zM20 18V6l-8.500 6z",
    forward: "M4 18l8.500-6L4 6zM13 6v12l8.500-6z",
    next: "M6 18l8.500-6L6 6zM16 6h2v12h-2z",
    sound: "M3 9v6h4l5 5V4L7 9zM16.500 12A4.500 4.500 0 0 0 14 8v8a4.500 4.500 0 0 0 2.500-4zM14 3.200v2.100a7 7 0 0 1 0 13.400v2.100a9 9 0 0 0 0-17.600z",
    muted: "M3 9v6h4l5 5V4L7 9zM21.500 9.900l-1.400-1.400-2.100 2.100-2.100-2.100-1.400 1.400 2.100 2.100-2.100 2.100 1.400 1.400 2.100-2.100 2.100 2.100 1.400-1.400-2.100-2.100z",
    full: "M5 14H3v7h7v-2H5zM3 10h2V5h5V3H3zM19 19h-5v2h7v-7h-2zM14 3v2h5v5h2V3z",
    small: "M3 16h5v5h2v-7H3zM8 8H3v2h7V3H8zM14 21h2v-5h5v-2h-7zM16 8V3h-2v7h7V8z",
  };

  const began = Date.now();
  let wish = null;
  /** The video this page was opened for. */
  let mine = "";
  let player = null;
  let asking = false;
  /** What Dailymotion last said of itself. */
  let state = {};
  let seen = false;
  let ended = false;
  let nextAsked = false;
  let trouble = "";
  /** The person asked for Dailymotion's own buttons back. */
  let stay = false;
  /** Who has the buttons now: null until Dailymotion is asked. */
  let ours = null;
  let full = null;
  /** The volume as the person had it, while Sleep mode lowers it. */
  let before = null;
  let lowered = null;
  /** Dailymotion reports a volume it was given a moment later. */
  let settled = false;
  let volumeSet = false;
  let filledAt = 0;
  let bar = null;
  /** Where the pointer last was on the page, if it is on it. */
  let pointer = null;
  /** The quality asked for last; Dailymotion says "Auto" for its own choice. */
  let picked = "default";
  let adBadge = null;

  const number = (value) => (typeof value === "number" && Number.isFinite(value) ? value : 0);
  const root = () => document.documentElement;
  const current = () => Boolean(wish) && state.videoId === wish.video;
  const clock = (seconds) => {
    const whole = Math.max(0, Math.floor(seconds));
    const two = (value) => String(value).padStart(2, "0");
    const hours = Math.floor(whole / 3600);
    return `${hours ? `${hours}:${two(Math.floor(whole / 60) % 60)}` : Math.floor(whole / 60)}:${two(whole % 60)}`;
  };
  /** A command Dailymotion turns down changes nothing. */
  const run = (name, ...values) => {
    try {
      Promise.resolve(player?.[name]?.(...values)).catch(() => {});
    } catch {
      // Its API changed.
    }
  };

  function readState() {
    Promise.resolve(player.getState()).then((now) => {
      if (now && typeof now === "object") state = now;
    }, () => {});
  }

  function findPlayer() {
    if (player || asking || trouble) return;
    if (Date.now() - began > PLAYER_LIMIT_MS) {
      trouble = "player";
      return;
    }
    if (typeof window.dailymotion?.getPlayer !== "function") return;
    asking = true;
    window.dailymotion.getPlayer().then((found) => {
      if (!found) return;
      player = found;
      const on = (name, listen) => {
        const event = window.dailymotion.events?.[name];
        if (event) player.on(event, listen);
      };
      for (const name of ["AD_START", "AD_END", "AD_PLAY"]) on(name, (now) => { state = now; show(); });
      on("VIDEO_END", (now) => {
        if (now?.videoId !== mine) return;
        state = now;
        ended = true;
      });
      readState();
    }, () => {}).finally(() => { asking = false; });
  }

  /** Hides the rest of the page, unless that would hide the video too. */
  function fill() {
    const frame = document.querySelector("#player-wrapper iframe");
    if (trouble === "page") return;
    if (!frame) {
      root().removeAttribute("data-kurogane");
      filledAt = 0;
      return;
    }
    if (!document.getElementById("kurogane-style")) {
      const style = document.createElement("style");
      style.id = "kurogane-style";
      style.textContent = CSS;
      root().append(style);
    }
    root().setAttribute("data-kurogane", "");
    filledAt ||= Date.now();
    if (Date.now() - filledAt < 1500) return;
    const box = frame.getBoundingClientRect();
    if (box.width < innerWidth * 0.9 || box.height < innerHeight * 0.9) {
      trouble = "page";
      root().removeAttribute("data-kurogane");
    }
  }

  const button = (icon, label, act) => {
    const node = document.createElement("button");
    node.type = "button";
    node.title = label;
    node.setAttribute("aria-label", label);
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    svg.append(path);
    node.append(svg);
    node.draw = (name) => path.setAttribute("d", ICONS[name]);
    node.draw(icon);
    node.addEventListener("click", act);
    return node;
  };
  const part = (name, ...children) => {
    const node = document.createElement("div");
    node.className = name;
    node.append(...children);
    return node;
  };
  const slider = (name, label) => {
    const node = document.createElement("input");
    node.type = "range";
    node.className = name;
    node.min = "0";
    node.setAttribute("aria-label", label);
    return node;
  };
  const choice = (label, act) => {
    const node = document.createElement("select");
    node.title = label;
    node.setAttribute("aria-label", label);
    node.addEventListener("change", () => act(node.value));
    node.offer = (options, chosen) => {
      const key = options.map(([value]) => value).join();
      if (node.dataset.key !== key) {
        node.dataset.key = key;
        node.replaceChildren(...options.map(([value, text]) => new Option(text, value)));
      }
      if (document.activeElement !== node) node.value = chosen;
      node.hidden = options.length < 2;
    };
    return node;
  };

  const toggle = () => {
    state = { ...state, playerIsPlaying: !state.playerIsPlaying };
    run(state.playerIsPlaying ? "play" : "pause");
    show();
  };
  const seek = (to) => {
    const time = Math.min(Math.max(0, to), Math.max(0, number(state.videoDuration) - 1));
    state = { ...state, videoTime: time };
    run("seek", time);
    show();
  };
  const setVolume = (value) => {
    const level = Math.min(1, Math.max(0, value));
    if (before !== null) volumeSet = true;
    before = lowered = null;
    state = { ...state, playerVolume: level, playerIsMuted: level === 0 };
    run("setMute", level === 0);
    run("setVolume", level);
    show();
  };
  const setFull = () => {
    full = !full;
    show();
  };
  const askNext = () => {
    if (wish?.next) nextAsked = true;
  };

  function build() {
    const node = document.createElement("div");
    node.id = "kurogane-controls";
    node.setAttribute("role", "group");
    node.setAttribute("aria-label", "Player controls");

    const title = part("title");
    title.dir = "auto";
    const back = document.createElement("button");
    back.type = "button";
    back.textContent = "Dailymotion";
    back.title = "Use Dailymotion's own buttons";
    back.addEventListener("click", () => { stay = true; show(); });

    const line = slider("seek", "Seek");
    line.step = "1";
    let held = false;
    line.addEventListener("input", () => { held = true; time.textContent = `${clock(+line.value)} / ${clock(number(state.videoDuration))}`; });
    line.addEventListener("change", () => { held = false; seek(+line.value); line.blur(); });

    const play = button("play", "Play", toggle);
    const mute = button("sound", "Mute", () => {
      const muted = !state.playerIsMuted;
      state = { ...state, playerIsMuted: muted };
      run("setMute", muted);
      show();
    });
    const volume = slider("volume", "Volume");
    volume.max = "1";
    volume.step = "0.05";
    volume.addEventListener("input", () => setVolume(+volume.value));
    const time = part("time");
    const speed = choice("Speed", (value) => run("setPlaybackSpeed", +value));
    const quality = choice("Quality", (value) => { picked = value; run("setQuality", value); });
    const next = button("next", "Next episode", askNext);
    const size = button("full", "Full screen", setFull);

    node.append(
      part("top", title, back),
      part("bottom", line, part("row",
        button("back", `Back ${STEP_S} seconds`, () => seek(number(state.videoTime) - STEP_S)),
        play,
        button("forward", `Forward ${STEP_S} seconds`, () => seek(number(state.videoTime) + STEP_S)),
        next, mute, volume, time, part("space"), speed, quality, size)),
    );

    let idle = 0;
    const wake = () => {
      node.classList.remove("is-idle");
      clearTimeout(idle);
      idle = setTimeout(() => {
        if (state.playerIsPlaying && !held) node.classList.add("is-idle");
      }, IDLE_MS);
    };
    let wasIdle = false;
    node.addEventListener("pointerdown", () => { wasIdle = node.classList.contains("is-idle"); wake(); }, true);
    node.addEventListener("pointermove", wake);
    // A tap on a phone only brings the buttons back; a click plays and pauses.
    node.addEventListener("click", (event) => {
      if (event.target === node && !(event.pointerType === "touch" && wasIdle)) toggle();
    });
    node.addEventListener("dblclick", (event) => { if (event.target === node) setFull(); });
    addEventListener("keydown", (event) => {
      if (!ours || event.ctrlKey || event.altKey || event.metaKey || event.target.closest?.("select, button, [role=dialog]")) return;
      const act = {
        " ": toggle, k: toggle, f: setFull, m: () => mute.click(), n: askNext,
        ArrowLeft: () => seek(number(state.videoTime) - STEP_S),
        ArrowRight: () => seek(number(state.videoTime) + STEP_S),
        ArrowUp: () => setVolume(number(state.playerVolume) + 0.05),
        ArrowDown: () => setVolume(number(state.playerVolume) - 0.05),
        Escape: () => { if (full) setFull(); },
      }[event.key.length === 1 ? event.key.toLowerCase() : event.key];
      if (!act) return;
      event.preventDefault();
      event.stopPropagation();
      act();
      wake();
    }, true);

    return {
      node,
      wake,
      draw() {
        const duration = number(state.videoDuration);
        title.textContent = wish.title;
        if (!held) {
          line.max = String(Math.floor(duration));
          line.value = String(number(state.videoTime));
          time.textContent = `${clock(number(state.videoTime))} / ${clock(duration)}`;
        }
        const label = state.playerIsPlaying ? "Pause" : "Play";
        play.draw(state.playerIsPlaying ? "pause" : "play");
        play.title = label;
        play.setAttribute("aria-label", label);
        if (!state.playerIsPlaying) node.classList.remove("is-idle");
        mute.draw(state.playerIsMuted ? "muted" : "sound");
        if (document.activeElement !== volume) volume.value = String(state.playerIsMuted ? 0 : number(state.playerVolume));
        speed.offer([0.5, 0.75, 1, 1.25, 1.5, 2].map((value) => [String(value), `${value}×`]), String(state.playerPlaybackSpeed ?? 1));
        const list = Array.isArray(state.videoQualitiesList) ? state.videoQualitiesList.map(String).filter((value) => /^\d+$/.test(value)) : [];
        quality.offer([["default", "Auto"], ...list.map((value) => [value, `${value}p`])], list.includes(picked) ? picked : "default");
        next.hidden = !wish.next;
        size.draw(full ? "small" : "full");
      },
    };
  }

  /** Puts the app's buttons up, or Dailymotion's back. */
  function show() {
    if (!player || !wish) return;
    const want = Boolean(wish.controls && !stay && !trouble && !state.adIsPlaying && root().hasAttribute("data-kurogane") && current());
    if (want !== ours && (want || ours !== null)) {
      run("setControls", !want);
      if (want && wish.bar) {
        bar ??= build();
        bar.wake();
      }
      ours = want;
    }
    if (!bar) return;
    if (!wish.bar) {
      bar.node.hidden = true;
      return;
    }
    if (!bar.node.isConnected) document.body.append(bar.node);
    bar.node.hidden = !ours;
    if (ours) bar.draw();
  }

  /** Sleep mode: never louder than `fade`, and back as it was afterwards. */
  function fade(level) {
    const now = number(state.playerVolume);
    if (lowered !== null && Math.abs(now - lowered) <= 0.02) settled = true;
    if (settled && lowered !== null && Math.abs(now - lowered) > 0.02) {
      // Moved inside Dailymotion's player.
      before = lowered = null;
      volumeSet = true;
      return;
    }
    if (typeof level !== "number") {
      if (before !== null) run("setVolume", before);
      before = lowered = null;
      return;
    }
    before ??= now;
    const wanted = Math.min(before, level);
    if (lowered === null || Math.abs(wanted - lowered) > 0.005) {
      lowered = wanted;
      settled = false;
      state = { ...state, playerVolume: wanted };
      run("setVolume", wanted);
    }
  }

  /** Dailymotion's notice about its cookies, or another of its dialogs. */
  function notice() {
    for (const node of document.querySelectorAll('[class*="CookiePopup__"], [role="dialog"], [role="alertdialog"], #didomi-host')) {
      const box = node.getBoundingClientRect();
      if (box.width > 20 && box.height > 20 && getComputedStyle(node).display !== "none") return box;
    }
    return null;
  }

  addEventListener("pointermove", (event) => { pointer = { x: event.clientX, y: event.clientY }; }, true);
  // Runs before the page has a document element: the window hears the pointer leave.
  addEventListener("pointerout", (event) => { if (!event.relatedTarget) pointer = null; }, true);

  /** What the app's controls ask of the player. */
  function command(asked) {
    if (!player || !asked || typeof asked !== "object") return;
    if (typeof asked.play === "boolean") {
      state = { ...state, playerIsPlaying: asked.play };
      run(asked.play ? "play" : "pause");
    }
    if (typeof asked.seek === "number") {
      if (ended && asked.seek < number(state.videoDuration) - STEP_S) ended = false;
      state = { ...state, videoTime: asked.seek };
      run("seek", asked.seek);
    }
    if (typeof asked.volume === "number") {
      state = { ...state, playerVolume: asked.volume };
      run("setVolume", asked.volume);
    }
    if (typeof asked.muted === "boolean") {
      state = { ...state, playerIsMuted: asked.muted };
      run("setMute", asked.muted);
    }
    if (typeof asked.speed === "number") run("setPlaybackSpeed", asked.speed);
    if (typeof asked.quality === "string") {
      picked = asked.quality;
      run("setQuality", asked.quality);
    }
    if (asked.fullscreen === false && document.fullscreenElement) document.exitFullscreen().catch(() => {});
  }

  /** How long the ad has left, and when Skip comes. */
  function countAd() {
    const playing = Boolean(player && state.adIsPlaying);
    // The frames press Skip only while the page says an ad plays.
    tell(window, playing);
    if (!playing && !adBadge) return;
    if (!adBadge) {
      adBadge = document.createElement("div");
      adBadge.id = "kurogane-ad";
      adBadge.setAttribute("aria-live", "polite");
      (document.body || root()).append(adBadge);
    }
    adBadge.hidden = !playing;
    if (!playing) return;
    const time = number(state.adTime);
    const left = number(state.adDuration) - time;
    const skipIn = Math.ceil(number(state.adSkipOffset) - time);
    let text = left > 0 ? `Ad \u00b7 ${clock(left)} left` : "Ad";
    if (state.adIsSkippable) text += skipIn > 0 ? ` \u00b7 skipping in ${skipIn}` : " \u00b7 skipping";
    adBadge.textContent = text;
  }

  window.__kuroganePage = Object.freeze({
    run: command,
    poll(asked) {
      mine ||= asked.video;
      // The window is on its way to another episode: this page has no say in it.
      if (asked.video !== mine) return null;
      wish = asked;
      full ??= Boolean(wish.controls && wish.fullscreen);
      findPlayer();
      fill();
      if (player) {
        readState();
        if (current()) {
          seen = true;
          if (ended && number(state.videoTime) < number(state.videoDuration) - STEP_S) ended = false;
          if (!state.adIsPlaying) fade(wish.fade);
        } else if ((wish.inside || (wish.controls && !stay)) && seen && state.playerIsPlaying) {
          // Dailymotion goes on to a video of its own; the app decides what plays next.
          run("pause");
        }
        show();
      }
      countAd();
      const box = notice();
      const answer = {
        ready: Boolean(player) && current(),
        time: current() ? number(state.videoTime) : 0,
        duration: current() ? number(state.videoDuration) : 0,
        playing: current() && Boolean(state.playerIsPlaying),
        ad: Boolean(state.adIsPlaying),
        ended,
        next: nextAsked || (seen && !ended && Boolean(state.videoId) && !current()),
        fullscreen: Boolean(full || document.fullscreenElement),
        volumeSet,
        error: trouble || (state.playerError ? "video" : ""),
        volume: number(state.playerVolume),
        muted: Boolean(state.playerIsMuted),
        speed: number(state.playerPlaybackSpeed) || 1,
        quality: picked,
        qualities: Array.isArray(state.videoQualitiesList) ? state.videoQualitiesList.map(String).filter((value) => /^\d{2,4}$/.test(value)) : [],
        buffering: Boolean(state.playerIsBuffering),
        notice: Boolean(box),
        hover: Boolean(box && pointer && pointer.x >= box.left && pointer.x <= box.right && pointer.y >= box.top && pointer.y <= box.bottom),
        noticeBox: box ? [box.left / innerWidth, box.top / innerHeight, box.width / innerWidth, box.height / innerHeight] : null,
      };
      volumeSet = false;
      return answer;
    },
  });

  /** Passes "an ad plays" to the frames inside, and theirs. */
  function tell(scope, playing) {
    const frames = scope.frames;
    for (let index = 0; index < (frames?.length ?? 0); index += 1) {
      try {
        frames[index].postMessage({ kuroganeAd: playing }, "*");
      } catch {
        // Gone already.
      }
    }
  }

  function frame() {
    if (window.__kuroganeFrame) return;
    Object.defineProperty(window, "__kuroganeFrame", { value: true });

    let adAt = 0;
    window.addEventListener("message", (event) => {
      if (event.source !== window.parent || typeof event.data?.kuroganeAd !== "boolean") return;
      adAt = event.data.kuroganeAd ? Date.now() : 0;
      tell(window, event.data.kuroganeAd);
    });

    // A window only for a click: an ad's own link, not one it opens by itself.
    const open = window.open;
    try {
      Object.defineProperty(window, "open", {
        configurable: false,
        writable: false,
        value: function (...args) {
          if (navigator.userActivation && !navigator.userActivation.isActive) return null;
          return open.apply(this, args);
        },
      });
    } catch {
      // Taken already.
    }

    const SKIP = /\bskip\b|\u062a\u062e\u0637(\u0651)?\u064a|\bpasser\b|\u00fcberspringen|\bsaltar\b|\batla\b/i;
    const pressed = new WeakMap();
    let hosts = [];
    let scanned = 0;

    const visible = (element) => {
      const box = element.getBoundingClientRect();
      if (box.width < 4 || box.height < 4) return false;
      const style = getComputedStyle(element);
      return style.visibility !== "hidden" && style.display !== "none" && Number(style.opacity) > 0.1;
    };
    const offered = (element) => {
      if (element.disabled || element.getAttribute("aria-disabled") === "true") return false;
      const label = `${element.getAttribute("aria-label") || ""} ${element.getAttribute("title") || ""} ${(element.textContent || "").slice(0, 40)}`;
      const named = `${element.id} ${typeof element.className === "string" ? element.className : ""}`;
      // "Skip in 5" is the count before it; it says nothing yet.
      if (/\d/.test(label) || /intro|recap|forward|back/i.test(label)) return false;
      return SKIP.test(label) || /skip/i.test(named);
    };
    const press = (element) => {
      const at = pressed.get(element);
      if (at && Date.now() - at < 2_000) return;
      pressed.set(element, Date.now());
      const box = element.getBoundingClientRect();
      const where = { bubbles: true, cancelable: true, composed: true, clientX: box.left + box.width / 2, clientY: box.top + box.height / 2 };
      for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup"]) {
        const Kind = type.startsWith("pointer") && typeof PointerEvent === "function" ? PointerEvent : MouseEvent;
        element.dispatchEvent(new Kind(type, { ...where, pointerType: "mouse", isPrimary: true }));
      }
      element.click();
    };
    const look = (scope) => {
      for (const element of scope.querySelectorAll('button, [role="button"], [class*="skip" i], [id*="skip" i]')) {
        if (offered(element) && visible(element)) press(element);
      }
    };

    setInterval(() => {
      if (!document.documentElement || Date.now() - adAt > 2_000) return;
      if (Date.now() - scanned > 2_000) {
        scanned = Date.now();
        hosts = [...document.querySelectorAll("*")].filter((element) => element.shadowRoot);
      }
      look(document);
      for (const host of hosts) if (host.shadowRoot) look(host.shadowRoot);
    }, 400);
  }
})();
