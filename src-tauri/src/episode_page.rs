// Episodes Dailymotion only shows on its own page: it embeds its player for
// paying customers alone and refuses to be framed. The page opens in a window
// of its own, where episode-page.js leaves only the video. The page gets no
// app commands: Rust asks the script where the episode is and passes it on.
// Phones do the same in the activity (android/EpisodePage.kt).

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
    /// An ad opens its site in the person's browser, one at a time.
    const BETWEEN_LINKS: Duration = Duration::from_secs(2);

    /// What the app wants of the page (`wish` in episode-page.js).
    #[derive(Clone, Debug, Serialize, Deserialize)]
    #[serde(rename_all = "camelCase")]
    pub struct PageWish {
        title: String,
        /// The app's buttons instead of Dailymotion's.
        controls: bool,
        /// Whether there is a next episode.
        next: bool,
        /// Sleep mode's highest volume.
        fade: Option<f64>,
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
        /// The window is gone. Never the page's to say.
        #[serde(skip_deserializing)]
        closed: bool,
    }

    /// Counts the episodes opened: only the newest is followed.
    static TURN: AtomicU64 = AtomicU64::new(0);
    static WISH: Mutex<Option<PageWish>> = Mutex::new(None);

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
                    || url
                        .host_str()
                        .is_some_and(|host| host == "dailymotion.com" || host.ends_with(".dailymotion.com"))))
    }

    fn build(app: &AppHandle, page: Url, title: &str) -> Result<WebviewWindow, String> {
        let opener = app.clone();
        let last = Mutex::new(None::<Instant>);
        WebviewWindowBuilder::new(app, WINDOW_LABEL, WebviewUrl::External(page))
            .title(title)
            .inner_size(1120.0, 630.0)
            .min_inner_size(360.0, 240.0)
            .center()
            .background_color(tauri::window::Color(0, 0, 0, 255))
            .initialization_script(SCRIPT)
            .on_navigation(may_open)
            .on_new_window(move |url, _| {
                if let Ok(mut last) = last.lock() {
                    if url.scheme() == "https" && last.is_none_or(|at| at.elapsed() > BETWEEN_LINKS) {
                        *last = Some(Instant::now());
                        let _ = opener.opener().open_url(url.as_str(), None::<&str>);
                    }
                }
                NewWindowResponse::Deny
            })
            .build()
            .map_err(|error| format!("The episode window could not open: {error}"))
    }

    /// Opens an episode, in the window that is already there if one is.
    /// `on_state` hears from it until another opens or the window closes.
    #[tauri::command]
    pub async fn episode_page_open(
        app: AppHandle,
        url: String,
        start: f64,
        wish: PageWish,
        on_state: Channel<PageState>,
    ) -> Result<(), String> {
        let (page, video) = page_at(&url, start).ok_or("Unsupported episode page")?;
        let turn = TURN.fetch_add(1, Ordering::SeqCst) + 1;
        let title = format!("{} - Kurogane", wish.title);
        set_wish(Some(wish));
        let window = match app.get_webview_window(WINDOW_LABEL) {
            Some(window) => {
                window.navigate(page).map_err(|error| error.to_string())?;
                let _ = window.set_title(&title);
                window
            }
            None => build(&app, page, &title)?,
        };
        let _ = window.set_focus();
        tauri::async_runtime::spawn(follow(app, window, turn, video, on_state));
        Ok(())
    }

    async fn follow(app: AppHandle, window: WebviewWindow, turn: u64, video: String, on_state: Channel<PageState>) {
        let (answers, mut inbox) = unbounded_channel::<String>();
        let mut full = window.is_fullscreen().unwrap_or(false);
        let mut tick = tokio::time::interval(POLL);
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
            while let Ok(answer) = inbox.try_recv() {
                let Ok(Some(state)) = serde_json::from_str::<Option<PageState>>(&answer) else {
                    continue;
                };
                if state.fullscreen != full {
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
        if let Some(window) = app.get_webview_window(WINDOW_LABEL) {
            let _ = window.destroy();
        }
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        #[test]
        fn only_an_episodes_page_opens() {
            let (page, video) = page_at("https://www.dailymotion.com/video/x8k77uc", 100.9).unwrap();
            assert_eq!(page.as_str(), "https://www.dailymotion.com/video/x8k77uc?start=100");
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
                next: false,
                fade: None,
            };
            let script = poll_script(&wish, "x8k77uc", true).unwrap();
            let json = script.split_once("poll(").unwrap().1.strip_suffix(") : null").unwrap();
            let asked: serde_json::Value = serde_json::from_str(json).unwrap();
            assert_eq!(asked["title"], wish.title);
            assert_eq!(asked["video"], "x8k77uc");
            assert_eq!(asked["fullscreen"], true);
        }

        #[test]
        fn the_page_cannot_say_it_closed() {
            let state: PageState =
                serde_json::from_str(r#"{"time":5.5,"closed":true,"volumeSet":true,"x":1}"#).unwrap();
            assert_eq!(
                state,
                PageState {
                    time: 5.5,
                    volume_set: true,
                    ..Default::default()
                }
            );
            assert!(serde_json::from_str::<Option<PageState>>("null").unwrap().is_none());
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
