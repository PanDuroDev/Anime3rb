//! Keeps a song for offline listening, from the sources that offer it as a
//! download themselves: AnimeThemes' files, and the Audius tracks whose artist
//! allows downloading. YouTube songs and live radio can't be kept.

use super::*;
use tauri::ipc::Channel;

/// No song offered here comes near this; it stops a runaway answer.
const MAX_SONG_BYTES: usize = 150 * 1024 * 1024;
/// A song takes as long as the connection needs; only silence ends it.
const STALLED: Duration = Duration::from_secs(25);

#[derive(Serialize, Clone, Copy, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DownloadProgress {
    received: u64,
    total: Option<u64>,
}

static CLIENT: OnceLock<Result<reqwest::Client, String>> = OnceLock::new();

fn client() -> Result<&'static reqwest::Client, String> {
    CLIENT
        .get_or_init(|| {
            reqwest::Client::builder()
                .user_agent(UA)
                .https_only(true)
                .connect_timeout(CONNECT_TIMEOUT)
                .read_timeout(STALLED)
                .redirect(https_redirects())
                .build()
                .map_err(|error| error.to_string())
        })
        .as_ref()
        .map_err(|error| format!("Downloads could not be initialized: {error}"))
}

/// The audio type to keep, or an error when the answer isn't a song.
fn audio_type(kind: &str, expected: Option<&str>) -> Result<String, String> {
    let kind = kind.split(';').next().unwrap_or("").trim();
    if kind.starts_with("audio/") {
        return Ok(kind.to_owned());
    }
    match expected {
        // File hosts often leave the type out.
        Some(expected) if kind.is_empty() || kind == "application/octet-stream" || kind == "application/ogg" => Ok(expected.to_owned()),
        _ => Err("The source didn't answer with a song".to_owned()),
    }
}

async fn fetch(stream: &MusicStream, progress: impl Fn(DownloadProgress)) -> Result<(String, Vec<u8>), String> {
    let mut response = client()?.get(&stream.url).send().await.map_err(|error| format!("The download failed: {}", error.without_url()))?;
    if is_cloudflare_challenge(&response) {
        return Err("The source answered with a browser challenge".to_owned());
    }
    if !response.status().is_success() {
        return Err(format!("The source answered HTTP {}", response.status().as_u16()));
    }
    let mime = audio_type(&content_type(&response), stream.mime.as_deref())?;
    let total = response.content_length();
    let too_large = || "This song is too large to keep".to_owned();
    if total.is_some_and(|total| total > MAX_SONG_BYTES as u64) {
        return Err(too_large());
    }
    let mut bytes = Vec::with_capacity(total.unwrap_or(0) as usize);
    let mut told = 0;
    progress(DownloadProgress { received: 0, total });
    while let Some(chunk) = response.chunk().await.map_err(|error| format!("The download stopped: {}", error.without_url()))? {
        if bytes.len() + chunk.len() > MAX_SONG_BYTES {
            return Err(too_large());
        }
        bytes.extend_from_slice(&chunk);
        if bytes.len() - told >= 128 * 1024 {
            told = bytes.len();
            progress(DownloadProgress { received: told as u64, total });
        }
    }
    if bytes.is_empty() || total.is_some_and(|total| total != bytes.len() as u64) {
        return Err("The download stopped before the end".to_owned());
    }
    Ok((mime, bytes))
}

/// The song from the first server that gives all of it.
async fn fetch_first(streams: &[MusicStream], progress: impl Fn(DownloadProgress)) -> Result<(String, Vec<u8>), String> {
    let mut failure = "The source did not return a secure download".to_owned();
    for stream in streams.iter().filter(|stream| https_url(&stream.url).is_some()) {
        match fetch(stream, &progress).await {
            Ok(song) => return Ok(song),
            Err(error) => failure = error,
        }
    }
    Err(failure)
}

/// The song's bytes, framed like cover art: one length byte, the type, the audio.
#[tauri::command]
pub async fn music_download(
    id: String,
    title: Option<String>,
    anime: Option<String>,
    on_progress: Channel<DownloadProgress>,
) -> Result<tauri::ipc::Response, String> {
    let streams = match parse_track_id(&id)? {
        TrackRef::Audius(id) => audius::download(&id).await?,
        TrackRef::AnimeThemes(id) => vec![animethemes::stream(id, title.as_deref(), anime.as_deref()).await?],
    };
    let (mime, bytes) = fetch_first(&streams, |progress| {
        let _ = on_progress.send(progress);
    })
    .await?;
    Ok(tauri::ipc::Response::new(frame_image_bytes(&mime, bytes)))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_audio_only() {
        assert_eq!(audio_type("audio/mpeg", None).as_deref(), Ok("audio/mpeg"));
        assert_eq!(audio_type("audio/ogg; codecs=vorbis", None).as_deref(), Ok("audio/ogg"));
        assert_eq!(audio_type("application/octet-stream", Some("audio/ogg")).as_deref(), Ok("audio/ogg"));
        assert!(audio_type("application/octet-stream", None).is_err());
        assert!(audio_type("text/html", Some("audio/ogg")).is_err());
    }

    /// Run with --ignored.
    #[tokio::test]
    #[ignore = "hits the live APIs"]
    async fn live_download() {
        let theme = animethemes::stream(388, Some("Haruka Kanata"), Some("Naruto")).await.unwrap();
        let tracks = audius::trending(30).await.unwrap();
        println!("{} of {} Audius songs can be kept", tracks.iter().filter(|track| track.downloadable).count(), tracks.len());
        let kept = tracks.iter().find(|track| track.downloadable).unwrap();
        let song = audius::download(kept.id.trim_start_matches("audius:")).await.unwrap();
        for streams in [vec![theme], song] {
            let (mime, bytes) = fetch_first(&streams, |_| ()).await.unwrap();
            println!("{mime} {} bytes", bytes.len());
        }
        let refused = tracks.iter().find(|track| !track.downloadable).unwrap();
        println!("refused: {:?}", audius::download(refused.id.trim_start_matches("audius:")).await.unwrap_err());
    }
}
