//! Episode downloads for the providers whose servers the app plays itself.
//!
//! Anime3rb has download links of its own (`episodes.rs`). The others offer
//! the same servers the player uses: an MP4 file, or an HLS stream cut into
//! short segments. Both are read here with the Referer the player's requests
//! carry. A stream is kept as one `.ts` file with the segments end to end and
//! a playlist that says where each one is, so it plays through hls.js as it
//! does online. Servers that only give an iframe, encrypt their stream or
//! keep the sound apart are left out.

use crate::episodes::{file_in, folder, Kind};
use crate::providers::embeds::{fetch_media, fetch_piece, granted_referer, safe_url};
use crate::scrape::downloads::DownloadOption;
use crate::scrape::parsing::sources::{PlaybackTarget, Source};
use serde::Serialize;
use std::collections::HashMap;
use std::io::Write;
use std::path::Path;
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;
use tauri::ipc::Channel;
use tauri::AppHandle;
use tokio::sync::Notify;

const PROBE_BUDGET: Duration = Duration::from_secs(20);
const MEASURE_BUDGET: Duration = Duration::from_secs(6);
/// Requests in flight for one download.
const PARALLEL: usize = 4;
const FILE_PIECE: u64 = 2 * 1024 * 1024;
/// Segments measured to tell a stream's size.
const SAMPLES: usize = 8;
/// Rounds of asking for a piece; each already repeats a failed request.
const ROUNDS: u32 = 4;

#[derive(Debug, Clone, PartialEq)]
enum Media {
    /// An MP4 file of this many bytes.
    File(u64),
    Stream(Playlist),
}

/// One server's video in one quality.
#[derive(Debug, Clone, PartialEq)]
struct Offer {
    /// 0 when neither the provider nor the server says.
    res: u32,
    size: Option<u64>,
    url: String,
    referer: String,
    media: Media,
}

// --- Playlists --------------------------------------------------------------

#[derive(Debug, Clone, PartialEq)]
struct Segment {
    url: String,
    seconds: f64,
    /// The timeline starts anew here.
    discontinuity: bool,
}

#[derive(Debug, Clone, PartialEq)]
struct Playlist {
    /// The header of a fragmented MP4 stream.
    init: Option<String>,
    segments: Vec<Segment>,
}

impl Playlist {
    fn seconds(&self) -> f64 {
        self.segments.iter().map(|segment| segment.seconds).sum()
    }

    /// The whole size, when the first `saved` addresses took `received` bytes.
    /// What a server announces as its bitrate can be far from the truth.
    fn expected_size(&self, saved: usize, received: u64) -> Option<u64> {
        let segments = saved.saturating_sub(usize::from(self.init.is_some()));
        let seconds: f64 = self.segments.iter().take(segments).map(|segment| segment.seconds).sum();
        (seconds > 0.0).then(|| ((received as f64 * self.seconds() / seconds) as u64).max(received))
    }

    /// Segments spread over the video, to measure.
    fn samples(&self) -> Vec<&Segment> {
        let count = self.segments.len();
        (0..SAMPLES.min(count)).map(|index| &self.segments[(index * 2 + 1) * count / (SAMPLES.min(count) * 2)]).collect()
    }

    /// Every address in the order the bytes are kept.
    fn urls(&self) -> Vec<String> {
        self.init.iter().cloned().chain(self.segments.iter().map(|segment| segment.url.clone())).collect()
    }
}

#[derive(Debug, PartialEq)]
struct Variant {
    url: String,
    res: u32,
}

/// `NAME=value` or `NAME="value"` in a playlist tag.
fn attribute<'a>(line: &'a str, name: &str) -> Option<&'a str> {
    let (_, mut rest) = line.split_once(':')?;
    loop {
        let (key, after) = rest.split_once('=')?;
        let (value, next) = match after.strip_prefix('"') {
            Some(quoted) => {
                let (value, next) = quoted.split_once('"')?;
                (value, next.trim_start_matches(','))
            }
            None => after.split_once(',').unwrap_or((after, "")),
        };
        if key.trim() == name {
            return Some(value.trim());
        }
        rest = next;
    }
}

/// The usual name of a picture size. Wide films lose height, not width:
/// 1920x816 is sold as 1080p.
fn named_resolution(size: &str) -> Option<u32> {
    let (width, height) = size.split_once(['x', 'X'])?;
    let (width, height): (u32, u32) = (width.parse().ok()?, height.parse().ok()?);
    let lines = height.max(width.saturating_mul(9) / 16);
    [240, 360, 480, 720, 1080, 1440, 2160].into_iter().min_by_key(|name| lines.abs_diff(*name))
}

fn parse_variants(base: &reqwest::Url, text: &str) -> Vec<Variant> {
    let mut variants = Vec::new();
    let mut lines = text.lines().map(str::trim).filter(|line| !line.is_empty());
    while let Some(line) = lines.next() {
        if !line.starts_with("#EXT-X-STREAM-INF:") {
            continue;
        }
        let Some(url) = lines.next().and_then(|target| base.join(target).ok()).and_then(|url| safe_url(url.as_str())) else {
            continue;
        };
        variants.push(Variant {
            url: url.to_string(),
            res: attribute(line, "RESOLUTION").and_then(named_resolution).unwrap_or(0),
        });
    }
    variants
}

/// The sound is a stream of its own, which one kept file can't hold.
fn has_separate_audio(text: &str) -> bool {
    text.lines().any(|line| {
        line.starts_with("#EXT-X-MEDIA:") && attribute(line, "TYPE") == Some("AUDIO") && attribute(line, "URI").is_some()
    })
}

fn parse_playlist(base: &reqwest::Url, text: &str) -> Result<Playlist, String> {
    let join = |target: &str| {
        base.join(target)
            .ok()
            .and_then(|url| safe_url(url.as_str()))
            .map(|url| url.to_string())
            .ok_or_else(|| "The stream names an unsupported address".to_owned())
    };
    let mut playlist = Playlist { init: None, segments: Vec::new() };
    let (mut seconds, mut discontinuity, mut ended) = (0.0, false, false);
    for line in text.lines().map(str::trim).filter(|line| !line.is_empty()) {
        if let Some(value) = line.strip_prefix("#EXTINF:") {
            seconds = value.split(',').next().and_then(|value| value.trim().parse().ok()).unwrap_or(0.0);
        } else if line == "#EXT-X-DISCONTINUITY" {
            discontinuity = true;
        } else if line == "#EXT-X-ENDLIST" {
            ended = true;
        } else if line.starts_with("#EXT-X-KEY:") {
            if attribute(line, "METHOD") != Some("NONE") {
                return Err("This server protects its stream".to_owned());
            }
        } else if line.starts_with("#EXT-X-BYTERANGE:") {
            return Err("This server's stream can't be kept".to_owned());
        } else if line.starts_with("#EXT-X-MAP:") {
            if playlist.init.is_some() || attribute(line, "BYTERANGE").is_some() {
                return Err("This server's stream can't be kept".to_owned());
            }
            playlist.init = Some(join(attribute(line, "URI").unwrap_or_default())?);
        } else if !line.starts_with('#') {
            playlist.segments.push(Segment { url: join(line)?, seconds, discontinuity });
            (seconds, discontinuity) = (0.0, false);
        }
    }
    if !ended || playlist.segments.is_empty() || playlist.seconds() <= 0.0 {
        return Err("This server's stream isn't a whole video".to_owned());
    }
    Ok(playlist)
}

/// The playlist of the kept file: the same segments as ranges of `video`.
fn kept_playlist(playlist: &Playlist, sizes: &[u64]) -> String {
    let longest = playlist.segments.iter().map(|segment| segment.seconds).fold(1.0, f64::max).ceil();
    let mut text = format!("#EXTM3U\n#EXT-X-VERSION:7\n#EXT-X-TARGETDURATION:{longest}\n#EXT-X-PLAYLIST-TYPE:VOD\n");
    let mut sizes = sizes.iter();
    let mut offset = 0;
    if playlist.init.is_some() {
        let size = sizes.next().copied().unwrap_or(0);
        text.push_str(&format!("#EXT-X-MAP:URI=\"video\",BYTERANGE=\"{size}@0\"\n"));
        offset = size;
    }
    for (segment, size) in playlist.segments.iter().zip(sizes) {
        if segment.discontinuity {
            text.push_str("#EXT-X-DISCONTINUITY\n");
        }
        text.push_str(&format!("#EXTINF:{:.6},\n#EXT-X-BYTERANGE:{size}@{offset}\nvideo\n", segment.seconds));
        offset += size;
    }
    text.push_str("#EXT-X-ENDLIST\n");
    text
}

/// Some servers answer a segment with an error page. MPEG-TS repeats its sync
/// byte every 188 bytes (hosts may put a few bytes before the first one).
fn is_media(body: &[u8]) -> bool {
    let fragment = body.get(4..8).is_some_and(|name| [b"ftyp", b"styp", b"moof", b"sidx"].iter().any(|known| name == *known));
    fragment
        || (0..body.len().min(4096)).any(|start| [0, 188, 376].iter().all(|step| body.get(start + step) == Some(&0x47)))
}

// --- Finding what can be kept -----------------------------------------------

/// What a server offers; nothing when it can't be kept or doesn't answer.
async fn probe(source: Source) -> Vec<Offer> {
    let Some(url) = safe_url(&source.src) else { return Vec::new() };
    let referer = granted_referer(&url).unwrap_or_default();
    if source.mime.as_deref() == Some("application/vnd.apple.mpegurl") {
        return probe_stream(&url, &referer, source.res).await.unwrap_or_default();
    }
    let Ok(head) = fetch_piece(&url, &referer, 0, 11).await else { return Vec::new() };
    let Ok(size) = head.total.parse::<u64>() else { return Vec::new() };
    if head.body.get(4..8) != Some(b"ftyp") {
        return Vec::new();
    }
    vec![Offer { res: source.res.unwrap_or(0), size: Some(size), url: url.to_string(), referer, media: Media::File(size) }]
}

async fn read_text(url: &reqwest::Url, referer: &str) -> Result<String, String> {
    let body = fetch_media(url, referer, None).await?;
    let text = String::from_utf8_lossy(&body).into_owned();
    if !text.trim_start().starts_with("#EXTM3U") {
        return Err("This server's stream doesn't answer".to_owned());
    }
    Ok(text)
}

async fn probe_stream(url: &reqwest::Url, referer: &str, res: Option<u32>) -> Result<Vec<Offer>, String> {
    let text = read_text(url, referer).await?;
    let offer = |url: String, res: u32, playlist: Playlist| Offer {
        res,
        // Measured later, only for the streams that are listed.
        size: None,
        url,
        referer: referer.to_owned(),
        media: Media::Stream(playlist),
    };
    if !text.contains("#EXT-X-STREAM-INF:") {
        let playlist = parse_playlist(url, &text)?;
        return Ok(vec![offer(url.to_string(), res.unwrap_or(0), playlist)]);
    }
    if has_separate_audio(&text) {
        return Err("This server's stream can't be kept".to_owned());
    }
    let mut offers = Vec::new();
    for variant in parse_variants(url, &text) {
        let Some(address) = safe_url(&variant.url) else { continue };
        let Ok(text) = read_text(&address, referer).await else { continue };
        let Ok(playlist) = parse_playlist(&address, &text) else { continue };
        let res = if variant.res > 0 { variant.res } else { res.unwrap_or(0) };
        offers.push(offer(variant.url, res, playlist));
    }
    Ok(offers)
}

/// Every server's qualities, best first. Within one quality whole files come
/// before streams, and the provider's own order is kept.
async fn find_offers(sources: Vec<Source>) -> Vec<Offer> {
    let mut tasks = tokio::task::JoinSet::new();
    let playable = sources.into_iter().filter(|source| !source.premium && matches!(source.target, PlaybackTarget::Direct { .. }));
    for (position, source) in playable.enumerate() {
        tasks.spawn(async move {
            (position, tokio::time::timeout(PROBE_BUDGET, probe(source)).await.unwrap_or_default())
        });
    }
    let mut found = Vec::new();
    while let Some(joined) = tasks.join_next().await {
        found.extend(joined);
    }
    found.sort_by_key(|(position, _)| *position);
    let mut offers: Vec<Offer> = found.into_iter().flat_map(|(_, offers)| offers).collect();
    offers.sort_by_key(|offer| (std::cmp::Reverse(offer.res), matches!(offer.media, Media::Stream(_))));
    offers
}

/// One line for each quality. A server that doesn't name its quality counts
/// only when none does.
fn options(offers: &[Offer]) -> Vec<DownloadOption> {
    let mut options: Vec<DownloadOption> = Vec::new();
    for offer in offers {
        if options.iter().all(|option| option.res != offer.res) && (offer.res > 0 || options.is_empty()) {
            options.push(DownloadOption { res: offer.res, size: offer.size, link: String::new() });
        }
    }
    options
}

async fn offers_for(app: AppHandle, url: String, provider: &str) -> Result<Vec<Offer>, String> {
    let data = crate::providers::resolve(Some(provider))?.episode(app, url).await?;
    Ok(find_offers(data.sources).await)
}

/// A stream's size, from the real sizes of a few of its segments.
async fn measure(playlist: Playlist, referer: String) -> Option<u64> {
    let mut tasks = tokio::task::JoinSet::new();
    for segment in playlist.samples() {
        let (url, seconds, referer) = (safe_url(&segment.url)?, segment.seconds, referer.clone());
        tasks.spawn(async move {
            let size: u64 = fetch_piece(&url, &referer, 0, 0).await.ok()?.total.parse().ok()?;
            Some((size, seconds))
        });
    }
    let (mut bytes, mut seconds) = (0, 0.0);
    while let Some(joined) = tasks.join_next().await {
        if let Ok(Some((size, length))) = joined {
            bytes += size;
            seconds += length;
        }
    }
    (seconds > 0.0).then(|| (bytes as f64 * playlist.seconds() / seconds) as u64)
}

/// Replaces the announced size of each listed stream with a measured one.
async fn measure_listed(offers: &mut [Offer]) {
    let mut tasks = tokio::task::JoinSet::new();
    let mut listed = Vec::new();
    for (index, offer) in offers.iter().enumerate() {
        if listed.contains(&offer.res) {
            continue;
        }
        listed.push(offer.res);
        if let Media::Stream(playlist) = &offer.media {
            let measured = measure(playlist.clone(), offer.referer.clone());
            tasks.spawn(async move { (index, tokio::time::timeout(MEASURE_BUDGET, measured).await.ok().flatten()) });
        }
    }
    while let Some(joined) = tasks.join_next().await {
        // Without an answer no size is better than a wrong one.
        if let Ok((index, size)) = joined {
            offers[index].size = size;
        }
    }
}

pub(crate) async fn download_options(app: AppHandle, url: String, provider: &str) -> Result<Vec<DownloadOption>, String> {
    let mut offers = offers_for(app, url, provider).await?;
    measure_listed(&mut offers).await;
    let options = options(&offers);
    if options.is_empty() {
        return Err("None of this episode's servers allows a download".to_owned());
    }
    Ok(options)
}

// --- Downloading ------------------------------------------------------------

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct Progress {
    received: u64,
    total: Option<u64>,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct Kept {
    size: u64,
    kind: Kind,
}

/// Asks again, a little later each time, while a piece doesn't arrive.
async fn persist<T, F>(attempt: impl Fn() -> F) -> Result<T, String>
where
    F: std::future::Future<Output = Result<T, String>>,
{
    let mut last = String::new();
    for round in 0..ROUNDS {
        if round > 0 {
            tokio::time::sleep(Duration::from_secs(1 << round)).await;
        }
        match attempt().await {
            Ok(value) => return Ok(value),
            Err(error) => last = error,
        }
    }
    Err(last)
}

/// `start..=end` in full: a server may send less than asked at a time.
async fn whole_piece(url: &reqwest::Url, referer: &str, start: u64, end: u64) -> Result<Vec<u8>, String> {
    let mut body = Vec::with_capacity((end - start + 1) as usize);
    while (body.len() as u64) < end - start + 1 {
        let from = start + body.len() as u64;
        let piece = persist(|| fetch_piece(url, referer, from, end)).await?;
        if piece.body.is_empty() {
            return Err("The server stopped sending the video".to_owned());
        }
        body.extend_from_slice(&piece.body);
    }
    Ok(body)
}

async fn whole_segment(url: &str, referer: &str) -> Result<Vec<u8>, String> {
    let url = safe_url(url).ok_or_else(|| "Unsupported stream URL".to_owned())?;
    persist(|| async {
        let body = fetch_media(&url, referer, None).await?;
        if is_media(&body) { Ok(body) } else { Err("The server didn't answer with a video".to_owned()) }
    })
    .await
}

/// Runs `fetch` for `0..count`, several at a time, and hands the answers to
/// `save` in order. Dropping it stops the requests.
async fn in_order<F>(
    count: usize,
    fetch: impl Fn(usize) -> F,
    mut save: impl FnMut(Vec<u8>) -> Result<(), String>,
) -> Result<(), String>
where
    F: std::future::Future<Output = Result<Vec<u8>, String>> + Send + 'static,
{
    let mut running = tokio::task::JoinSet::new();
    let mut early: HashMap<usize, Vec<u8>> = HashMap::new();
    let (mut asked, mut saved) = (0, 0);
    while saved < count {
        // Counted from the one being waited for, so early answers can't pile up.
        while asked < count && asked < saved + PARALLEL {
            let (index, answer) = (asked, fetch(asked));
            running.spawn(async move { (index, answer.await) });
            asked += 1;
        }
        let (index, body) = running
            .join_next()
            .await
            .and_then(Result::ok)
            .ok_or_else(|| "The download stopped before the end".to_owned())?;
        early.insert(index, body?);
        while let Some(body) = early.remove(&saved) {
            save(body)?;
            saved += 1;
        }
    }
    Ok(())
}

fn unsaved(error: std::io::Error) -> String {
    format!("The download could not be saved: {error}")
}

/// Writes an offer into `part` and returns what it became.
async fn fetch_offer(offer: &Offer, part: &Path, progress: impl Fn(Progress)) -> Result<Kept, String> {
    let kind = match offer.media {
        Media::File(_) => Kind::Mp4,
        Media::Stream(_) => Kind::Stream,
    };
    let mut file = std::fs::File::create(part.join(kind.video_name())).map_err(unsaved)?;
    let mut sizes = Vec::new();
    let mut received = 0;
    let save = |body: Vec<u8>| {
        file.write_all(&body).map_err(unsaved)?;
        sizes.push(body.len() as u64);
        received += body.len() as u64;
        let total = match &offer.media {
            Media::File(size) => Some(*size),
            Media::Stream(playlist) => playlist.expected_size(sizes.len(), received),
        };
        progress(Progress { received, total });
        Ok(())
    };
    match &offer.media {
        Media::File(size) => {
            let size = *size;
            let url = safe_url(&offer.url).ok_or_else(|| "Unsupported download link".to_owned())?;
            let fetch = |index: usize| {
                let (url, referer, start) = (url.clone(), offer.referer.clone(), index as u64 * FILE_PIECE);
                async move { whole_piece(&url, &referer, start, (start + FILE_PIECE).min(size) - 1).await }
            };
            in_order(size.div_ceil(FILE_PIECE) as usize, fetch, save).await?;
        }
        Media::Stream(playlist) => {
            let urls = playlist.urls();
            let fetch = |index: usize| {
                let (url, referer) = (urls[index].clone(), offer.referer.clone());
                async move { whole_segment(&url, &referer).await }
            };
            in_order(urls.len(), fetch, save).await?;
            std::fs::write(part.join(Kind::PLAYLIST_NAME), kept_playlist(playlist, &sizes)).map_err(unsaved)?;
        }
    }
    file.sync_all().map_err(unsaved)?;
    Ok(Kept { size: received, kind })
}

/// The playlist goes last: a stream without one isn't complete.
fn move_into_place(folder: &Path, part: &Path, id: &str, kind: Kind) -> Result<(), String> {
    let video = file_in(folder, id, kind)?;
    std::fs::rename(part.join(kind.video_name()), &video).map_err(unsaved)?;
    if kind == Kind::Stream {
        std::fs::rename(part.join(Kind::PLAYLIST_NAME), video.with_extension("m3u8")).map_err(unsaved)?;
    }
    Ok(())
}

fn running() -> &'static Mutex<HashMap<String, Arc<Notify>>> {
    static RUNNING: OnceLock<Mutex<HashMap<String, Arc<Notify>>>> = OnceLock::new();
    RUNNING.get_or_init(Default::default)
}

/// Clears the unfinished files however a download ends.
struct Cleanup<'a> {
    id: &'a str,
    part: &'a Path,
}

impl Drop for Cleanup<'_> {
    fn drop(&mut self) {
        if let Ok(mut running) = running().lock() {
            running.remove(self.id);
        }
        let _ = std::fs::remove_dir_all(self.part);
    }
}

/// Keeps an episode in quality `res`. The servers' addresses expire, so they
/// are looked up again; when one server fails, the next with that quality is tried.
#[tauri::command]
pub async fn episode_save(
    app: AppHandle,
    url: String,
    provider: String,
    res: u32,
    id: String,
    on_progress: Channel<Progress>,
) -> Result<Kept, String> {
    let folder = folder(&app)?;
    file_in(&folder, &id, Kind::Mp4)?;
    let part = folder.join(format!("{id}.part"));
    let cancel = Arc::new(Notify::new());
    {
        let mut running = running().lock().map_err(|_| "Downloads are unavailable".to_owned())?;
        if running.contains_key(&id) {
            return Err("This episode is already downloading".to_owned());
        }
        running.insert(id.clone(), cancel.clone());
    }
    let _cleanup = Cleanup { id: &id, part: &part };
    std::fs::create_dir_all(&part).map_err(unsaved)?;

    let work = async {
        let offers = offers_for(app, url, &provider).await?;
        let mut last = "No server offers this quality any more. Choose it again".to_owned();
        for offer in offers.iter().filter(|offer| offer.res == res) {
            let progress = |progress| {
                let _ = on_progress.send(progress);
            };
            match fetch_offer(offer, &part, progress).await {
                Ok(kept) => {
                    move_into_place(&folder, &part, &id, kept.kind)?;
                    return Ok(kept);
                }
                Err(error) => last = error,
            }
        }
        Err(last)
    };
    tokio::select! {
        result = work => result,
        _ = cancel.notified() => Err("The download was cancelled".to_owned()),
    }
}

#[tauri::command]
pub async fn episode_save_cancel(id: String) {
    if let Some(cancel) = running().lock().ok().and_then(|running| running.get(&id).cloned()) {
        cancel.notify_one();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn base() -> reqwest::Url {
        reqwest::Url::parse("https://cdn.example/a/master.m3u8?t=1").unwrap()
    }

    fn segments(head: &str) -> String {
        format!(
            "#EXTM3U\n#EXT-X-TARGETDURATION:10\n{head}#EXTINF:9.5,\nseg-1.ts?t=1\n#EXT-X-DISCONTINUITY\n#EXTINF:4,\nhttps://other.example/seg-2.ts\n#EXT-X-ENDLIST\n"
        )
    }

    fn offer(res: u32, media: Media) -> Offer {
        Offer { res, size: None, url: "https://cdn.example/a".into(), referer: String::new(), media }
    }

    #[test]
    fn names_qualities_by_their_width() {
        for (size, name) in [("1920x816", 1080), ("1280x544", 720), ("852x464", 480), ("640x360", 360), ("960x720", 720), ("428x232", 240)] {
            assert_eq!(named_resolution(size), Some(name), "{size}");
        }
        assert_eq!(named_resolution("wide"), None);
    }

    #[test]
    fn reads_the_qualities_of_a_master_playlist() {
        let text = "#EXTM3U\n#EXT-X-STREAM-INF:PROGRAM-ID=1,BANDWIDTH=800,RESOLUTION=1280x692,CODECS=\"avc1.64001f,mp4a.40.2\"\nlow/index.m3u8\n#EXT-X-I-FRAME-STREAM-INF:BANDWIDTH=1,URI=\"x\"\n#EXT-X-STREAM-INF:CODECS=\"a,RESOLUTION=1x1\",BANDWIDTH=900,AVERAGE-BANDWIDTH=700,RESOLUTION=1920x1040\nhttps://b.example/high.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=1\nhttp://plain.example/a.m3u8\n";
        assert_eq!(parse_variants(&base(), text), [
            Variant { url: "https://cdn.example/a/low/index.m3u8".into(), res: 720 },
            Variant { url: "https://b.example/high.m3u8".into(), res: 1080 },
        ]);
    }

    #[test]
    fn keeps_only_whole_open_streams() {
        let playlist = parse_playlist(&base(), &segments("")).unwrap();
        assert_eq!(playlist.urls(), ["https://cdn.example/a/seg-1.ts?t=1", "https://other.example/seg-2.ts"]);
        assert_eq!(playlist.seconds(), 13.5);
        assert!(parse_playlist(&base(), &segments("#EXT-X-KEY:METHOD=NONE\n")).is_ok());
        assert!(parse_playlist(&base(), &segments("#EXT-X-KEY:METHOD=AES-128,URI=\"k\"\n")).is_err());
        assert!(parse_playlist(&base(), &segments("#EXT-X-BYTERANGE:10@0\n")).is_err());
        assert!(parse_playlist(&base(), &segments("").replace("#EXT-X-ENDLIST", "")).is_err(), "a live stream");
        assert!(parse_playlist(&base(), &segments("").replace("https://other", "http://other")).is_err());
        assert!(has_separate_audio("#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID=\"a\",URI=\"a.m3u8\""));
        assert!(!has_separate_audio("#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID=\"a\"\n#EXT-X-MEDIA:TYPE=SUBTITLES,URI=\"s\""));
    }

    #[test]
    fn the_expected_size_never_falls_below_what_arrived() {
        let playlist = parse_playlist(&base(), &segments("#EXT-X-MAP:URI=\"init.mp4\"\n")).unwrap();
        assert_eq!(playlist.expected_size(1, 30), None, "only the header");
        assert_eq!(playlist.expected_size(2, 950), Some(1350));
        assert_eq!(playlist.expected_size(3, 5000), Some(5000));
    }

    #[test]
    fn measures_segments_from_the_whole_video() {
        let segment = |index: usize| Segment { url: index.to_string(), seconds: 1.0, discontinuity: false };
        let picked = |count: usize| {
            let playlist = Playlist { init: None, segments: (0..count).map(segment).collect() };
            playlist.samples().iter().map(|segment| segment.url.parse().unwrap()).collect::<Vec<usize>>()
        };
        assert_eq!(picked(80), [5, 15, 25, 35, 45, 55, 65, 75]);
        assert_eq!(picked(3), [0, 1, 2]);
    }

    #[test]
    fn writes_where_each_segment_is() {
        let playlist = parse_playlist(&base(), &segments("#EXT-X-MAP:URI=\"init.mp4\"\n")).unwrap();
        let text = kept_playlist(&playlist, &[30, 100, 50]);
        assert!(text.contains("#EXT-X-TARGETDURATION:10\n"), "{text}");
        assert!(
            text.ends_with("#EXT-X-MAP:URI=\"video\",BYTERANGE=\"30@0\"\n#EXTINF:9.500000,\n#EXT-X-BYTERANGE:100@30\nvideo\n#EXT-X-DISCONTINUITY\n#EXTINF:4.000000,\n#EXT-X-BYTERANGE:50@130\nvideo\n#EXT-X-ENDLIST\n"),
            "{text}"
        );
    }

    #[test]
    fn tells_video_from_an_error_page() {
        let mut stream = vec![0u8; 800];
        for at in [20, 208, 396] {
            stream[at] = 0x47;
        }
        assert!(is_media(&stream));
        assert!(is_media(b"\0\0\0\x18stypmsdh"));
        assert!(!is_media(b"<!doctype html><title>GGG</title>"));
        assert!(!is_media(b""));
    }

    #[test]
    fn lists_each_quality_once() {
        let file = || Media::File(9);
        let listed = |offers: &[Offer]| options(offers).iter().map(|option| option.res).collect::<Vec<_>>();
        assert_eq!(listed(&[offer(1080, file()), offer(1080, file()), offer(720, file()), offer(0, file())]), [1080, 720]);
        assert_eq!(listed(&[offer(0, file()), offer(0, file())]), [0]);
        assert!(listed(&[]).is_empty());
    }

    #[tokio::test]
    async fn saves_answers_in_order_and_stops_at_a_failure() {
        let later = |index: usize| async move {
            tokio::time::sleep(Duration::from_millis(if index % 2 == 0 { 8 } else { 1 })).await;
            Ok(vec![index as u8])
        };
        let mut saved = Vec::new();
        in_order(10, later, |body| {
            saved.extend(body);
            Ok(())
        })
        .await
        .unwrap();
        assert_eq!(saved, (0..10).collect::<Vec<u8>>());
        let broken = |index: usize| async move { if index == 3 { Err("gone".to_owned()) } else { Ok(vec![0]) } };
        assert_eq!(in_order(10, broken, |_| Ok(())).await, Err("gone".to_owned()));
    }
}
