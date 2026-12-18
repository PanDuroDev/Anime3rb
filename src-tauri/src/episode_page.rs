// Episodes Dailymotion only shows on its own page: it embeds its player for
// paying customers alone and refuses to be framed. episode-page.js leaves only
// the video of that page. On Windows the page lies inside the app's window,
// under the player, which is see-through there: the app's controls work it
// (components/player/DailymotionVideo.tsx). Elsewhere it opens in a window of
// its own, and phones show it over the app (android/EpisodePage.kt). The page
// gets no app commands: Rust asks the script where the episode is and passes
// it on, and passes the app's commands to it.

/// Windows that hold a page of another site (navigation_guard.rs).
pub(crate) const WINDOW_LABEL: &str = "episode-page";

#[cfg(desktop)]
pub use desktop::*;

#[cfg(desktop)]
mod desktop {
    use super::WINDOW_LABEL;
    use crate::providers::dailymotion::video_page;
    use serde::{Deserialize, Serialize};
    use std::sync::Mutex;
    use std::sync::atomic::{AtomicU64, Ordering};
    use std::time::{Duration, Instant};
    use tauri::ipc::Channel;
    use tauri::webview::NewWindowResponse;
    use tauri::{AppHandle, Manager, Url, WebviewUrl, WebviewWindow, WebviewWindowBuilder};
    use tauri_plugin_opener::OpenerExt;
    use tokio::sync::mpsc::unbounded_channel;

    const SCRIPT: &str = include_str!("episode-page.js");
    const POLL: Duration = Duration::from_millis(400);
    const INSIDE_POLL: Duration = Duration::from_millis(250);
    /// An ad opens its site in the person's browser, one at a time.
    const BETWEEN_LINKS: Duration = Duration::from_secs(2);

    /// What the app wants of the page (`wish` in episode-page.js).
    #[derive(Clone, Debug, Serialize, Deserialize)]
    #[serde(rename_all = "camelCase")]
    pub struct PageWish {
        title: String,
        /// The app's buttons instead of Dailymotion's.
        controls: bool,
        /// The page draws the app's buttons itself (a window of its own).
        #[serde(default)]
        bar: bool,
        /// The page lies inside the app's window, under the app's player.
        #[serde(default)]
        inside: bool,
        /// Whether there is a next episode.
        next: bool,
        /// Sleep mode's highest volume.
        fade: Option<f64>,
    }

    /// Something the app's controls ask of Dailymotion's player.
    #[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
    #[serde(rename_all = "camelCase", default)]
    pub struct PageCommand {
        play: Option<bool>,
        seek: Option<f64>,
        volume: Option<f64>,
        muted: Option<bool>,
        speed: Option<f64>,
        quality: Option<String>,
        fullscreen: Option<bool>,
    }

    impl PageCommand {
        /// Only what Dailymotion's player could be asked anyway.
        fn checked(mut self) -> Self {
            let within = |value: Option<f64>, low: f64, high: f64| {
                value
                    .filter(|value| value.is_finite())
                    .map(|value| value.clamp(low, high))
            };
            self.seek = within(self.seek, 0.0, 86_400.0);
            self.volume = within(self.volume, 0.0, 1.0);
            self.speed = within(self.speed, 0.25, 4.0);
            self.quality = self.quality.filter(|name| {
                name == "default"
                    || (!name.is_empty()
                        && name.len() <= 5
                        && name.bytes().all(|byte| byte.is_ascii_digit()))
            });
            self
        }
    }

    /// Where the page lies in the app's window, in its pixels, and whether it
    /// is above the app's page (its own buttons, an ad) or under it.
    #[derive(Clone, Copy, Debug, Default, PartialEq, Deserialize)]
    #[cfg_attr(not(windows), allow(dead_code))]
    #[serde(rename_all = "camelCase", default)]
    pub struct Place {
        x: i32,
        y: i32,
        width: i32,
        height: i32,
        over: bool,
        shown: bool,
    }

    /// The page's answer. It is another site's word, so only these fields pass.
    #[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
    #[serde(rename_all = "camelCase", default)]
    pub struct PageState {
        ready: bool,
        time: f64,
        duration: f64,
        playing: bool,
        ad: bool,
        ended: bool,
        next: bool,
        fullscreen: bool,
        volume_set: bool,
        error: String,
        volume: f64,
        muted: bool,
        speed: f64,
        quality: String,
        qualities: Vec<String>,
        buffering: bool,
        /// Dailymotion shows a notice (its cookies), and the pointer is on it.
        notice: bool,
        hover: bool,
        /// Where the notice is, in parts of the page's width and height.
        notice_box: Option<[f64; 4]>,
        /// The window is gone. Never the page's to say.
        #[serde(skip_deserializing)]
        closed: bool,
    }

    /// Counts the episodes opened: only the newest is followed.
    static TURN: AtomicU64 = AtomicU64::new(0);
    static WISH: Mutex<Option<PageWish>> = Mutex::new(None);
    /// Where the page lies in the app's window, when it does.
    static PLACE: Mutex<Option<Place>> = Mutex::new(None);

    fn set_wish(wish: Option<PageWish>) {
        if let Ok(mut kept) = WISH.lock() {
            *kept = wish;
        }
    }

    /// The episode's page, starting where it was left.
    fn page_at(url: &str, start: f64) -> Option<(Url, String)> {
        let mut page = video_page(url)?;
        let video = page.path().trim_start_matches("/video/").to_owned();
        if start.is_finite() && start >= 1.0 {
            page.set_query(Some(&format!("start={}", start.min(86_400.0) as u32)));
        }
        Some((page, video))
    }

    fn poll_script(wish: &PageWish, video: &str, fullscreen: bool) -> Option<String> {
        let mut asked = serde_json::to_value(wish).ok()?;
        asked["video"] = video.into();
        asked["fullscreen"] = fullscreen.into();
        Some(format!(
            "window.__kuroganePage ? window.__kuroganePage.poll({asked}) : null"
        ))
    }

    /// Pages of Dailymotion only. WebKitGTK also asks about the frames inside
    /// the page (the player, its ads), and can't tell them apart.
    fn may_open(url: &Url) -> bool {
        url.as_str() == "about:blank"
            || (url.scheme() == "https"
                && (cfg!(target_os = "linux")
                    || url.host_str().is_some_and(|host| {
                        host == "dailymotion.com" || host.ends_with(".dailymotion.com")
                    })))
    }

    fn build(
        app: &AppHandle,
        page: Url,
        title: &str,
        inside: bool,
    ) -> Result<WebviewWindow, String> {
        let opener = app.clone();
        let last = Mutex::new(None::<Instant>);
        let builder = WebviewWindowBuilder::new(app, WINDOW_LABEL, WebviewUrl::External(page))
            .title(title)
            .background_color(tauri::window::Color(0, 0, 0, 255));
        #[cfg(windows)]
        let builder = if inside {
            let main = app
                .get_webview_window("main")
                .ok_or("The app's window is gone")?;
            let parent = main.hwnd().map_err(|error| error.to_string())?;
            builder
                .parent_raw(parent)
                .decorations(false)
                .shadow(false)
                .skip_taskbar(true)
                .focused(false)
                .inner_size(16.0, 9.0)
        } else {
            builder
                .inner_size(1120.0, 630.0)
                .min_inner_size(360.0, 240.0)
                .center()
        };
        #[cfg(not(windows))]
        let builder = {
            let _ = inside;
            builder
                .inner_size(1120.0, 630.0)
                .min_inner_size(360.0, 240.0)
                .center()
        };
        builder
            .initialization_script(SCRIPT)
            .on_navigation(may_open)
            .on_new_window(move |url, _| {
                if let Ok(mut last) = last.lock() {
                    if url.scheme() == "https" && last.is_none_or(|at| at.elapsed() > BETWEEN_LINKS)
                    {
                        *last = Some(Instant::now());
                        let _ = opener.opener().open_url(url.as_str(), None::<&str>);
                    }
                }
                NewWindowResponse::Deny
            })
            .build()
            .map_err(|error| format!("The episode window could not open: {error}"))
    }

    /// Opens an episode, in the window that is already there if one is. With
    /// `place` the page lies inside the app's window (Windows only).
    /// `on_state` hears from it until another opens or the window closes.
    #[tauri::command]
    pub async fn episode_page_open(
        app: AppHandle,
        url: String,
        start: f64,
        wish: PageWish,
        place: Option<Place>,
        on_state: Channel<PageState>,
    ) -> Result<(), String> {
        let (page, video) = page_at(&url, start).ok_or("Unsupported episode page")?;
        let inside = cfg!(windows) && place.is_some();
        let turn = TURN.fetch_add(1, Ordering::SeqCst) + 1;
        let title = format!("{} - Kurogane", wish.title);
        set_wish(Some(wish));
        set_place(if inside { place } else { None });
        let existing = app.get_webview_window(WINDOW_LABEL);
        let window = match existing {
            // A window of its own does not become a part of the app's, nor the other way.
            Some(window) if is_inside(&app, &window) == inside => {
                window.navigate(page).map_err(|error| error.to_string())?;
                let _ = window.set_title(&title);
                window
            }
            other => {
                if let Some(window) = other {
                    let _ = window.destroy();
                }
                build(&app, page, &title, inside)?
            }
        };
        if inside {
            arrange(&app, false);
        } else {
            let _ = window.set_focus();
        }
        tauri::async_runtime::spawn(follow(app, window, turn, video, inside, on_state));
        Ok(())
    }

    fn set_place(place: Option<Place>) {
        if let Ok(mut kept) = PLACE.lock() {
            *kept = place;
        }
    }

    #[cfg(windows)]
    fn is_inside(app: &AppHandle, window: &WebviewWindow) -> bool {
        let parent = app
            .get_webview_window("main")
            .and_then(|main| main.hwnd().ok());
        parent.is_some_and(|parent| {
            native::parent(window.hwnd().ok().map(|hwnd| hwnd.0)) == Some(parent.0 as isize)
        })
    }

    #[cfg(not(windows))]
    fn is_inside(_: &AppHandle, _: &WebviewWindow) -> bool {
        false
    }

    /// Puts the page where the app last said, on the thread that owns windows.
    /// `focus` gives the keys back to the app's page once the episode's goes under it.
    fn arrange(app: &AppHandle, focus: bool) {
        #[cfg(windows)]
        {
            let Some(place) = PLACE.lock().ok().and_then(|place| *place) else {
                return;
            };
            let handle = app.clone();
            let _ = app.run_on_main_thread(move || {
                let Some(window) = handle.get_webview_window(WINDOW_LABEL) else {
                    return;
                };
                if let Ok(hwnd) = window.hwnd() {
                    native::place(hwnd.0, &place);
                }
                if focus && !place.over {
                    if let Some(main) = handle.get_webview_window("main") {
                        if main.is_focused().unwrap_or(false) {
                            let _ = AsRef::<tauri::Webview>::as_ref(&main).set_focus();
                        }
                    }
                }
            });
        }
        #[cfg(not(windows))]
        let _ = (app, focus);
    }

    /// The page inside the app's window moves with the player, and goes above
    /// the app's page when its own buttons are wanted.
    #[tauri::command]
    pub async fn episode_page_place(app: AppHandle, place: Place) {
        let was = PLACE.lock().ok().and_then(|kept| *kept);
        let Some(was) = was else {
            return;
        };
        set_place(Some(place));
        arrange(&app, was.over && !place.over);
    }

    /// Passes a command of the app's controls on to Dailymotion's player.
    #[tauri::command]
    pub async fn episode_page_run(app: AppHandle, command: PageCommand) -> Result<(), String> {
        let window = app
            .get_webview_window(WINDOW_LABEL)
            .ok_or("The episode's page is closed")?;
        let command =
            serde_json::to_string(&command.checked()).map_err(|error| error.to_string())?;
        window
            .eval(format!(
                "window.__kuroganePage && window.__kuroganePage.run({command})"
            ))
            .map_err(|error| error.to_string())
    }

    async fn follow(
        app: AppHandle,
        window: WebviewWindow,
        turn: u64,
        video: String,
        inside: bool,
        on_state: Channel<PageState>,
    ) {
        let (answers, mut inbox) = unbounded_channel::<String>();
        let mut full = window.is_fullscreen().unwrap_or(false);
        // The app's own controls follow the time more closely.
        let mut tick = tokio::time::interval(if inside { INSIDE_POLL } else { POLL });
        let mut ticks = 0_u32;
        loop {
            tick.tick().await;
            if TURN.load(Ordering::SeqCst) != turn {
                return;
            }
            if app.get_webview_window(WINDOW_LABEL).is_none() {
                let _ = on_state.send(PageState {
                    closed: true,
                    ..Default::default()
                });
                return;
            }
            // The app was closed: its episode goes too.
            if app.get_webview_window("main").is_none() {
                let _ = window.destroy();
                return;
            }
            // Full screen inside the page moves its window: put it back.
            ticks = ticks.wrapping_add(1);
            if inside && ticks % 4 == 0 {
                arrange(&app, false);
            }
            while let Ok(answer) = inbox.try_recv() {
                let Ok(Some(mut state)) = serde_json::from_str::<Option<PageState>>(&answer) else {
                    continue;
                };
                state.qualities.truncate(12);
                if !inside && state.fullscreen != full {
                    full = state.fullscreen;
                    let _ = window.set_fullscreen(full);
                }
                if on_state.send(state).is_err() {
                    let _ = window.destroy();
                    return;
                }
            }
            let script = WISH
                .lock()
                .ok()
                .and_then(|wish| poll_script(wish.as_ref()?, &video, full));
            if let Some(script) = script {
                let answers = answers.clone();
                let _ = window.eval_with_callback(script, move |answer| {
                    let _ = answers.send(answer);
                });
            }
        }
    }

    #[tauri::command]
    pub async fn episode_page_wish(wish: PageWish) {
        set_wish(Some(wish));
    }

    #[tauri::command]
    pub async fn episode_page_close(app: AppHandle) {
        TURN.fetch_add(1, Ordering::SeqCst);
        set_wish(None);
        set_place(None);
        if let Some(window) = app.get_webview_window(WINDOW_LABEL) {
            let _ = window.destroy();
        }
    }

    /// The few window functions of Windows the page inside the app's window needs.
    #[cfg(windows)]
    mod native {
        use super::Place;
        use std::ffi::c_void;

        #[link(name = "user32")]
        unsafe extern "system" {
            fn SetWindowPos(
                window: *mut c_void,
                after: *mut c_void,
                x: i32,
                y: i32,
                width: i32,
                height: i32,
                flags: u32,
            ) -> i32;
            fn GetWindowLongPtrW(window: *mut c_void, index: i32) -> isize;
            fn SetWindowLongPtrW(window: *mut c_void, index: i32, value: isize) -> isize;
            fn GetParent(window: *mut c_void) -> *mut c_void;
        }

        const GWL_STYLE: i32 = -16;
        /// Would cut the page away wherever the app's page lies over it.
        const WS_CLIPSIBLINGS: isize = 0x0400_0000;
        const HWND_TOP: isize = 0;
        const HWND_BOTTOM: isize = 1;
        const SWP_NOACTIVATE: u32 = 0x0010;
        const SWP_SHOWWINDOW: u32 = 0x0040;
        const SWP_HIDEWINDOW: u32 = 0x0080;

        pub fn parent(window: Option<*mut c_void>) -> Option<isize> {
            let window = window?;
            // SAFETY: GetParent only reads; a window that is gone answers null.
            let parent = unsafe { GetParent(window) };
            (!parent.is_null()).then_some(parent as isize)
        }

        pub fn place(window: *mut c_void, place: &Place) {
            let size = |value: i32| value.clamp(0, 16_384);
            let (width, height) = (size(place.width), size(place.height));
            let shown = place.shown && width > 0 && height > 0;
            let after = if place.over { HWND_TOP } else { HWND_BOTTOM };
            // SAFETY: the window is this process's own and alive: the caller
            // just got it from Tauri on the thread that owns it.
            unsafe {
                let style = GetWindowLongPtrW(window, GWL_STYLE);
                if style & WS_CLIPSIBLINGS != 0 {
                    SetWindowLongPtrW(window, GWL_STYLE, style & !WS_CLIPSIBLINGS);
                }
                let flags = SWP_NOACTIVATE
                    | if shown {
                        SWP_SHOWWINDOW
                    } else {
                        SWP_HIDEWINDOW
                    };
                SetWindowPos(
                    window,
                    after as *mut c_void,
                    place.x,
                    place.y,
                    width,
                    height,
                    flags,
                );
            }
        }
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        #[test]
        fn only_an_episodes_page_opens() {
            let (page, video) =
                page_at("https://www.dailymotion.com/video/x8k77uc", 100.9).unwrap();
            assert_eq!(
                page.as_str(),
                "https://www.dailymotion.com/video/x8k77uc?start=100"
            );
            assert_eq!(video, "x8k77uc");
            let (page, _) = page_at("https://www.dailymotion.com/video/x8k77uc", f64::NAN).unwrap();
            assert_eq!(page.query(), None);
            assert!(page_at("https://www.dailymotion.com/signin", 0.0).is_none());
            assert!(page_at("https://example.com/video/x8k77uc", 0.0).is_none());
        }

        #[test]
        fn the_window_stays_on_dailymotion() {
            let open = |url: &str| may_open(&Url::parse(url).unwrap());
            assert!(open("https://www.dailymotion.com/video/x8k77uc"));
            assert!(!open("http://www.dailymotion.com/"));
            assert!(!open("file:///etc/passwd"));
            if cfg!(not(target_os = "linux")) {
                assert!(!open("https://example.com/"));
                assert!(!open("https://evildailymotion.com/"));
            }
        }

        #[test]
        fn a_title_cannot_leave_its_string() {
            let wish = PageWish {
                title: "\"}); alert(1); ({\"".to_owned(),
                controls: true,
                bar: false,
                inside: false,
                next: false,
                fade: None,
            };
            let script = poll_script(&wish, "x8k77uc", true).unwrap();
            let json = script
                .split_once("poll(")
                .unwrap()
                .1
                .strip_suffix(") : null")
                .unwrap();
            let asked: serde_json::Value = serde_json::from_str(json).unwrap();
            assert_eq!(asked["title"], wish.title);
            assert_eq!(asked["video"], "x8k77uc");
            assert_eq!(asked["fullscreen"], true);
        }

        #[test]
        fn commands_stay_within_what_the_player_takes() {
            let command: PageCommand = serde_json::from_str(
                r#"{"seek":-5,"volume":3,"speed":100,"quality":"1080","play":true,"x":"alert(1)"}"#,
            )
            .unwrap();
            let command = command.checked();
            assert_eq!(
                (command.seek, command.volume, command.speed),
                (Some(0.0), Some(1.0), Some(4.0))
            );
            assert_eq!(
                (command.quality.as_deref(), command.play),
                (Some("1080"), Some(true))
            );
            for quality in ["'); alert(1)//", "", "123456", "auto"] {
                let command = PageCommand {
                    quality: Some(quality.to_owned()),
                    ..Default::default()
                }
                .checked();
                assert_eq!(command.quality, None, "{quality}");
            }
            assert_eq!(
                PageCommand {
                    seek: Some(f64::NAN),
                    ..Default::default()
                }
                .checked()
                .seek,
                None
            );
        }

        #[test]
        fn the_page_cannot_say_it_closed() {
            let state: PageState =
                serde_json::from_str(r#"{"time":5.5,"closed":true,"volumeSet":true,"x":1}"#)
                    .unwrap();
            assert_eq!(
                state,
                PageState {
                    time: 5.5,
                    volume_set: true,
                    ..Default::default()
                }
            );
            assert!(
                serde_json::from_str::<Option<PageState>>("null")
                    .unwrap()
                    .is_none()
            );
        }
    }
}

/// Phones open the page through the activity (`window.Anime3rbAndroid`).
#[cfg(not(desktop))]
#[tauri::command]
pub async fn episode_page_open() -> Result<(), String> {
    Err("Episode pages need the Android app's own browser".to_owned())
}

#[cfg(not(desktop))]
#[tauri::command]
pub async fn episode_page_wish() {}

#[cfg(not(desktop))]
#[tauri::command]
pub async fn episode_page_close() {}

#[cfg(not(desktop))]
#[tauri::command]
pub async fn episode_page_place() {}

#[cfg(not(desktop))]
#[tauri::command]
pub async fn episode_page_run() -> Result<(), String> {
    Err("Episode pages need the Android app's own browser".to_owned())
}
