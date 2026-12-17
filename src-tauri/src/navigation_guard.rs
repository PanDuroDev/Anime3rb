// Keeps every app window on the app's own pages. Embedded players (CNo's
// Vidfast and CineSrc refuse a sandboxed iframe) could otherwise navigate the
// whole window to an outside site; the frame itself still loads normally.
// External links open in the system browser through the opener plugin.

use tauri::plugin::{Builder, TauriPlugin};
use tauri::{Runtime, Url};

pub(crate) fn app_page(url: &Url) -> bool {
    match url.scheme() {
        "tauri" | "asset" | "about" => true,
        "http" | "https" => matches!(
            url.host_str(),
            Some("tauri.localhost" | "asset.localhost" | "ipc.localhost" | "localhost" | "127.0.0.1")
        ),
        _ => false,
    }
}

pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("navigation-guard")
        .on_navigation(|webview, url| {
            // A download window has to pass the site's browser check, which
            // reloads the page. It holds no app page and has no app commands.
            // Neither does an episode's page, which has its own rule too.
            let outside = webview.label().starts_with(crate::episodes::WINDOW_PREFIX)
                || webview.label() == crate::episode_page::WINDOW_LABEL;
            let allowed = app_page(url) || (url.scheme() == "https" && outside);
            if !allowed {
                eprintln!("Blocked a window navigation away from the app: {}", url.origin().ascii_serialization());
            }
            allowed
        })
        .build()
}

#[cfg(test)]
mod tests {
    use super::app_page;
    use tauri::Url;

    #[test]
    fn only_app_pages_may_replace_the_window() {
        let url = |value: &str| Url::parse(value).unwrap();
        assert!(app_page(&url("tauri://localhost/index.html")));
        assert!(app_page(&url("http://tauri.localhost/watch/a/1")));
        assert!(app_page(&url("https://tauri.localhost/")));
        assert!(app_page(&url("http://localhost:1420/")));
        assert!(app_page(&url("about:blank")));
        assert!(!app_page(&url("https://vidfast.vc/ad-landing")));
        assert!(!app_page(&url("https://cinesrc.st/")));
        assert!(!app_page(&url("http://localhost.evil.example/")));
        assert!(!app_page(&url("javascript:alert(1)")));
    }
}
