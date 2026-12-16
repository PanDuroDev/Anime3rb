//! Episodes kept on the device. They are whole video files (often hundreds of
//! megabytes), so unlike songs they live on disk and are played from there
//! through the `stream` protocol, a chunk at a time.
//!
//! Anime3rb puts a browser check in front of its download links. The link is
//! therefore opened in a real browser window, where the person passes the
//! check when the site asks for it; the file the browser then receives is
//! saved here. Android does the same from EpisodeDownloads.kt. The other
//! providers' episodes are fetched by `provider_downloads.rs`.

use crate::providers::embeds::chunk_range;
use serde::Serialize;
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager};

/// The windows opened for a download; the navigation guard lets them browse.
pub(crate) const WINDOW_PREFIX: &str = "episode-download-";

/// How a kept episode is stored.
#[derive(Serialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    /// `<id>.mp4`
    Mp4,
    /// `<id>.ts`, and `<id>.m3u8` that says where its segments are.
    Stream,
}

impl Kind {
    pub(crate) const PLAYLIST_NAME: &str = "episode.m3u8";

    fn extension(self) -> &'static str {
        match self {
            Self::Mp4 => "mp4",
            Self::Stream => "ts",
        }
    }

    /// The video's name until the download is complete.
    pub(crate) fn video_name(self) -> &'static str {
        match self {
            Self::Mp4 => "episode.mp4",
            Self::Stream => "episode.ts",
        }
    }
}

pub(crate) fn folder(app: &AppHandle) -> Result<PathBuf, String> {
    // The same folder MainActivity.kt gives to Android's download manager.
    #[cfg(target_os = "android")]
    let base = app.path().video_dir();
    #[cfg(not(target_os = "android"))]
    let base = app.path().app_local_data_dir();
    Ok(base.map_err(|error| format!("This device can't keep downloads: {error}"))?.join("episodes"))
}

/// File ids come from the page (a UUID), so they can never name another path.
fn valid_id(id: &str) -> bool {
    id.len() == 36 && id.chars().all(|character| character.is_ascii_hexdigit() || character == '-')
}

pub(crate) fn file_in(folder: &Path, id: &str, kind: Kind) -> Result<PathBuf, String> {
    if !valid_id(id) {
        return Err("Unknown download".to_owned());
    }
    Ok(folder.join(format!("{id}.{}", kind.extension())))
}

/// The size of a complete download, or an error when it isn't an MP4 video.
fn check_video(path: &Path) -> Result<u64, String> {
    let mut head = [0u8; 12];
    let mut file = std::fs::File::open(path).map_err(|_| "The downloaded file is missing".to_owned())?;
    let is_video = file.read_exact(&mut head).is_ok() && &head[4..8] == b"ftyp";
    if !is_video {
        return Err("Anime3rb didn't answer with a video".to_owned());
    }
    file.metadata().map(|data| data.len()).map_err(|error| error.to_string())
}

/// The size of a finished file; one that isn't a video is deleted.
#[tauri::command]
pub async fn episode_file_check(app: AppHandle, id: String) -> Result<u64, String> {
    let path = file_in(&folder(&app)?, &id, Kind::Mp4)?;
    check_video(&path).inspect_err(|_| {
        let _ = std::fs::remove_file(&path);
    })
}

#[tauri::command]
pub async fn episode_file_remove(app: AppHandle, id: String) -> Result<(), String> {
    let video = file_in(&folder(&app)?, &id, Kind::Mp4)?;
    for path in [video.with_extension("m3u8"), video.with_extension("ts"), video] {
        match std::fs::remove_file(path) {
            Err(error) if error.kind() != std::io::ErrorKind::NotFound => return Err(format!("The episode could not be removed: {error}")),
            _ => {}
        }
    }
    Ok(())
}

/// Deletes what no profile lists any more: downloads cut off when the app
/// closed, and files whose entry is gone. Returns the listed files that exist.
fn sweep(folder: &Path, keep: &[String]) -> Vec<String> {
    let mut found = Vec::new();
    for entry in std::fs::read_dir(folder).into_iter().flatten().flatten() {
        let name = entry.file_name().to_string_lossy().into_owned();
        let Some((id, extension)) = name.rsplit_once('.').filter(|(id, _)| valid_id(id)) else { continue };
        let path = entry.path();
        let kept = keep.iter().any(|kept| kept == id)
            && match extension {
                "mp4" => true,
                // Each half of a stream needs the other.
                "ts" => path.with_extension("m3u8").exists(),
                "m3u8" => path.with_extension("ts").exists(),
                _ => false,
            };
        if kept {
            if extension != "ts" {
                found.push(id.to_owned());
            }
        } else if ["mp4", "ts", "m3u8", "part"].contains(&extension) {
            let _ = if path.is_dir() { std::fs::remove_dir_all(path) } else { std::fs::remove_file(path) };
        }
    }
    found
}

#[tauri::command]
pub async fn episode_files_sweep(app: AppHandle, keep: Vec<String>) -> Result<Vec<String>, String> {
    Ok(sweep(&folder(&app)?, &keep))
}

// --- Playing ----------------------------------------------------------------

/// The id in `stream://localhost/episode%2F<id>`, if the request is for a kept episode.
pub(crate) fn requested_episode(path: &str) -> Option<String> {
    let decoded = urlencoding::decode(path.trim_start_matches('/')).ok()?;
    decoded.strip_prefix("episode/").filter(|id| valid_id(id)).map(str::to_owned)
}

fn plain(status: u16, message: &str) -> tauri::http::Response<Vec<u8>> {
    tauri::http::Response::builder()
        .status(status)
        .header("content-type", "text/plain")
        .body(message.as_bytes().to_vec())
        .unwrap_or_default()
}

fn read_range(path: &Path, range: Option<&str>) -> std::io::Result<tauri::http::Response<Vec<u8>>> {
    let mut file = std::fs::File::open(path)?;
    let total = file.metadata()?.len();
    let (start, end) = chunk_range(range);
    if start >= total {
        return Ok(plain(416, "Past the end of the episode"));
    }
    let end = end.min(total - 1);
    let mut body = vec![0; (end - start + 1) as usize];
    file.seek(SeekFrom::Start(start))?;
    file.read_exact(&mut body)?;
    Ok(tauri::http::Response::builder()
        .status(206)
        .header("content-type", "video/mp4")
        .header("accept-ranges", "bytes")
        .header("access-control-allow-origin", "*")
        .header("content-length", body.len().to_string())
        .header("content-range", format!("bytes {start}-{end}/{total}"))
        .body(body)
        .unwrap_or_default())
}

pub(crate) async fn episode_response(app: AppHandle, id: String, request: tauri::http::Request<Vec<u8>>) -> tauri::http::Response<Vec<u8>> {
    let Ok(path) = folder(&app).and_then(|folder| file_in(&folder, &id, Kind::Mp4)) else {
        return plain(404, "Unknown episode");
    };
    let range = request.headers().get("range").and_then(|value| value.to_str().ok()).map(str::to_owned);
    tauri::async_runtime::spawn_blocking(move || read_range(&path, range.as_deref()))
        .await
        .ok()
        .and_then(Result::ok)
        .unwrap_or_else(|| plain(404, "This episode is no longer on the device"))
}

/// The largest segment of a stream handed out at once.
const SEGMENT_MAX_BYTES: u64 = 64 * 1024 * 1024;

/// `bytes=<first>-<last>` of a kept stream, as hls.js asks for a segment.
fn read_segment(path: &Path, range: &str) -> Result<Vec<u8>, String> {
    let (start, end) = range
        .strip_prefix("bytes=")
        .and_then(|value| value.split_once('-'))
        .and_then(|(start, end)| Some((start.parse::<u64>().ok()?, end.parse::<u64>().ok()?)))
        .filter(|(start, end)| start <= end && end - start < SEGMENT_MAX_BYTES)
        .ok_or_else(|| "Unsupported range".to_owned())?;
    let gone = |_| "This episode is no longer on the device".to_owned();
    let mut file = std::fs::File::open(path).map_err(gone)?;
    if end >= file.metadata().map_err(gone)?.len() {
        return Err("Past the end of the episode".to_owned());
    }
    let mut body = vec![0; (end - start + 1) as usize];
    file.seek(SeekFrom::Start(start)).map_err(gone)?;
    file.read_exact(&mut body).map_err(gone)?;
    Ok(body)
}

/// A kept stream for hls.js: `https://episode.invalid/<id>/index.m3u8`, and the
/// segments that playlist names as ranges of `video` beside it.
#[tauri::command]
pub async fn episode_stream(app: AppHandle, url: String, range: Option<String>) -> Result<tauri::ipc::Response, String> {
    let unknown = || "Unknown episode".to_owned();
    let (id, name) = url
        .strip_prefix("https://episode.invalid/")
        .and_then(|path| path.split_once('/'))
        .filter(|(_, name)| ["index.m3u8", "video"].contains(name))
        .ok_or_else(unknown)?;
    let video = file_in(&folder(&app)?, id, Kind::Stream)?;
    let is_playlist = name == "index.m3u8";
    tauri::async_runtime::spawn_blocking(move || {
        if is_playlist {
            std::fs::read(video.with_extension("m3u8")).map_err(|_| "This episode is no longer on the device".to_owned())
        } else {
            read_segment(&video, range.as_deref().unwrap_or_default())
        }
    })
    .await
    .map_err(|error| error.to_string())?
    .map(tauri::ipc::Response::new)
}

// --- Downloading ------------------------------------------------------------

#[cfg(desktop)]
pub use desktop::*;

#[cfg(desktop)]
mod desktop {
    use super::*;
    use crate::scrape::downloads::valid_download_link;
    use crate::scrape::parsing::urls::valid_video_source_url;
    use std::collections::HashMap;
    use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
    use std::sync::{Mutex, OnceLock};
    use std::time::{Duration, Instant};
    use tauri::ipc::Channel;
    use tauri::webview::DownloadEvent;
    use tauri::{WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent};
    use tokio::sync::mpsc::{unbounded_channel, UnboundedSender};

    /// Time to pass the site's check before the window gives up.
    const CHECK_TIMEOUT: Duration = Duration::from_secs(5 * 60);
    /// The free files arrive slowly; only silence ends a download.
    const STALLED: Duration = Duration::from_secs(2 * 60);

    #[derive(Debug)]
    enum Signal {
        Started,
        Finished(bool),
        Closed,
        Cancelled,
    }

    fn running() -> &'static Mutex<HashMap<String, UnboundedSender<Signal>>> {
        static RUNNING: OnceLock<Mutex<HashMap<String, UnboundedSender<Signal>>>> = OnceLock::new();
        RUNNING.get_or_init(Default::default)
    }

    /// Closes the window and clears the unfinished file however a download ends.
    struct Cleanup {
        id: String,
        window: Option<WebviewWindow>,
        part: PathBuf,
    }

    impl Drop for Cleanup {
        fn drop(&mut self) {
            if let Ok(mut running) = running().lock() {
                running.remove(&self.id);
            }
            if let Some(window) = self.window.take() {
                let _ = window.destroy();
            }
            // A cancelled file can stay locked for a moment; the next start sweeps it.
            let _ = std::fs::remove_dir_all(&self.part);
        }
    }

    /// Browsers write to a temporary name first, so everything in the folder counts.
    /// `fs::metadata` and not the directory entry: Windows updates that one late.
    fn received(part: &Path) -> u64 {
        std::fs::read_dir(part)
            .into_iter()
            .flatten()
            .flatten()
            .filter_map(|entry| std::fs::metadata(entry.path()).ok())
            .map(|data| data.len())
            .sum()
    }

    #[tauri::command]
    pub async fn episode_download(app: AppHandle, link: String, id: String, on_progress: Channel<u64>) -> Result<u64, String> {
        if !valid_download_link(&link) {
            return Err("Unsupported download link".to_owned());
        }
        let folder = folder(&app)?;
        let file = file_in(&folder, &id, Kind::Mp4)?;
        let part = folder.join(format!("{id}.part"));
        let (signals, mut inbox) = unbounded_channel();
        {
            let mut running = running().lock().map_err(|_| "Downloads are unavailable".to_owned())?;
            if running.contains_key(&id) {
                return Err("This episode is already downloading".to_owned());
            }
            running.insert(id.clone(), signals.clone());
        }
        let mut cleanup = Cleanup { id, window: None, part: part.clone() };
        std::fs::create_dir_all(&part).map_err(|error| format!("The download could not be saved: {error}"))?;

        static NEXT: AtomicU64 = AtomicU64::new(0);
        let label = format!("{WINDOW_PREFIX}{}", NEXT.fetch_add(1, Ordering::Relaxed));
        let url = reqwest::Url::parse(&link).map_err(|error| error.to_string())?;
        let target = part.join("episode.mp4");
        let taken = AtomicBool::new(false);
        let events = signals.clone();
        let window = WebviewWindowBuilder::new(&app, label, WebviewUrl::External(url))
            .title("Kurogane - Download")
            .inner_size(560.0, 640.0)
            .center()
            .on_navigation(|url| url.as_str() == "about:blank" || valid_video_source_url(url.as_str()))
            .on_download(move |_webview, event| match event {
                DownloadEvent::Requested { url, destination } => {
                    // One window brings one file.
                    if !valid_video_source_url(url.as_str()) || taken.swap(true, Ordering::Relaxed) {
                        return false;
                    }
                    *destination = target.clone();
                    let _ = events.send(Signal::Started);
                    true
                }
                DownloadEvent::Finished { success, .. } => {
                    let _ = events.send(Signal::Finished(success));
                    true
                }
                _ => true,
            })
            .build()
            .map_err(|error| format!("The download window could not open: {error}"))?;
        window.on_window_event(move |event| {
            if matches!(event, WindowEvent::Destroyed) {
                let _ = signals.send(Signal::Closed);
            }
        });
        cleanup.window = Some(window.clone());

        let mut started = false;
        let mut bytes = 0;
        let mut last_change = Instant::now();
        let mut tick = tokio::time::interval(Duration::from_millis(500));
        loop {
            tokio::select! {
                signal = inbox.recv() => match signal {
                    Some(Signal::Started) => {
                        started = true;
                        last_change = Instant::now();
                        // The browser keeps downloading behind the app.
                        let _ = window.hide();
                        let _ = on_progress.send(0);
                    }
                    Some(Signal::Finished(true)) => break,
                    Some(Signal::Finished(false)) => return Err("The download stopped before the end".to_owned()),
                    Some(Signal::Closed) if !started => return Err("The download window was closed".to_owned()),
                    Some(Signal::Closed | Signal::Cancelled) | None => return Err("The download was cancelled".to_owned()),
                },
                _ = tick.tick() => {
                    // A hidden window must not keep the app running after it is closed.
                    if app.get_webview_window("main").is_none() {
                        return Err("The app was closed".to_owned());
                    }
                    if !started {
                        if last_change.elapsed() > CHECK_TIMEOUT {
                            return Err("The site's check wasn't completed in time".to_owned());
                        }
                        continue;
                    }
                    let now = received(&part);
                    if now != bytes {
                        bytes = now;
                        last_change = Instant::now();
                        let _ = on_progress.send(bytes);
                    } else if last_change.elapsed() > STALLED {
                        return Err("The download stopped answering".to_owned());
                    }
                }
            }
        }
        let size = check_video(&part.join("episode.mp4"))?;
        // On disk for real before it is listed as kept.
        let _ = std::fs::OpenOptions::new().write(true).open(part.join("episode.mp4")).and_then(|video| video.sync_all());
        std::fs::rename(part.join("episode.mp4"), &file).map_err(|error| format!("The download could not be saved: {error}"))?;
        Ok(size)
    }

    #[tauri::command]
    pub async fn episode_download_cancel(id: String) {
        if let Some(signals) = running().lock().ok().and_then(|running| running.get(&id).cloned()) {
            let _ = signals.send(Signal::Cancelled);
        }
    }
}

/// Phones download through the activity (`window.Anime3rbAndroid`), not here.
#[cfg(not(desktop))]
#[tauri::command]
pub async fn episode_download(link: String, id: String) -> Result<u64, String> {
    let _ = (link, id);
    Err("Downloads need the Android app's own browser".to_owned())
}

#[cfg(not(desktop))]
#[tauri::command]
pub async fn episode_download_cancel(id: String) {
    let _ = id;
}

#[cfg(test)]
mod tests {
    use super::*;

    const ID: &str = "a375cb32-2cef-4e03-8537-fac1c65fdff0";
    const OTHER: &str = "b375cb32-2cef-4e03-8537-fac1c65fdff0";

    struct Scratch(PathBuf);
    impl Scratch {
        fn new(name: &str) -> Self {
            let path = std::env::temp_dir().join(format!("anime3rb-{name}-{}", std::process::id()));
            let _ = std::fs::remove_dir_all(&path);
            std::fs::create_dir_all(&path).unwrap();
            Self(path)
        }
    }
    impl Drop for Scratch {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    fn video(length: usize) -> Vec<u8> {
        let mut bytes = b"\0\0\0\x20ftypisom".to_vec();
        bytes.resize(length, 7);
        bytes
    }

    #[test]
    fn only_a_uuid_names_a_file() {
        assert_eq!(requested_episode(&format!("/episode%2F{ID}")).as_deref(), Some(ID));
        assert_eq!(requested_episode(&format!("/episode/{ID}")).as_deref(), Some(ID));
        assert!(requested_episode("/episode%2F..%2F..%2Fsecret").is_none());
        assert!(requested_episode("/https%3A%2F%2Fcdn.example%2Fa.mp4").is_none());
        assert!(file_in(Path::new("x"), "../../a", Kind::Mp4).is_err());
    }

    #[test]
    fn refuses_a_web_page_saved_as_a_video() {
        let scratch = Scratch::new("check");
        let path = scratch.0.join("a.mp4");
        std::fs::write(&path, b"<!doctype html><title>Just a moment</title>").unwrap();
        assert!(check_video(&path).is_err());
        std::fs::write(&path, video(100)).unwrap();
        assert_eq!(check_video(&path), Ok(100));
    }

    #[test]
    fn serves_the_asked_range() {
        let scratch = Scratch::new("range");
        let path = scratch.0.join("a.mp4");
        std::fs::write(&path, video(100)).unwrap();
        let header = |response: &tauri::http::Response<Vec<u8>>| response.headers()["content-range"].to_str().unwrap().to_owned();
        let whole = read_range(&path, None).unwrap();
        assert_eq!((whole.status().as_u16(), header(&whole).as_str(), whole.body().len()), (206, "bytes 0-99/100", 100));
        let some = read_range(&path, Some("bytes=4-7")).unwrap();
        assert_eq!((header(&some).as_str(), some.body().as_slice()), ("bytes 4-7/100", b"ftyp".as_slice()));
        assert_eq!(header(&read_range(&path, Some("bytes=90-500")).unwrap()), "bytes 90-99/100");
        assert_eq!(read_range(&path, Some("bytes=100-")).unwrap().status().as_u16(), 416);
    }

    #[test]
    fn reads_a_stream_by_its_segments() {
        let scratch = Scratch::new("segment");
        let path = scratch.0.join("a.ts");
        std::fs::write(&path, (0..100).collect::<Vec<u8>>()).unwrap();
        assert_eq!(read_segment(&path, "bytes=10-12"), Ok(vec![10, 11, 12]));
        for range in ["", "bytes=10-", "bytes=12-10", "bytes=90-100", "bytes=0-99999999999"] {
            assert!(read_segment(&path, range).is_err(), "{range}");
        }
    }

    #[test]
    fn keeps_a_stream_only_with_its_playlist() {
        let scratch = Scratch::new("sweep-stream");
        for name in [format!("{ID}.ts"), format!("{ID}.m3u8"), format!("{OTHER}.ts")] {
            std::fs::write(scratch.0.join(name), b"x").unwrap();
        }
        assert_eq!(sweep(&scratch.0, &[ID.to_owned(), OTHER.to_owned()]), [ID]);
        assert_eq!(std::fs::read_dir(&scratch.0).unwrap().count(), 2);
        assert!(sweep(&scratch.0, &[]).is_empty());
        assert_eq!(std::fs::read_dir(&scratch.0).unwrap().count(), 0);
    }

    #[test]
    fn sweeps_only_what_no_one_lists() {
        let scratch = Scratch::new("sweep");
        for name in [format!("{ID}.mp4"), format!("{OTHER}.mp4"), "notes.txt".to_owned()] {
            std::fs::write(scratch.0.join(name), b"x").unwrap();
        }
        std::fs::create_dir(scratch.0.join(format!("{ID}.part"))).unwrap();
        assert_eq!(sweep(&scratch.0, &[ID.to_owned(), "gone".to_owned()]), [ID]);
        let mut left: Vec<String> = std::fs::read_dir(&scratch.0).unwrap().map(|entry| entry.unwrap().file_name().into_string().unwrap()).collect();
        left.sort();
        assert_eq!(left, [format!("{ID}.mp4"), "notes.txt".to_owned()]);
    }
}
