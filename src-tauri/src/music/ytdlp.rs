//! yt-dlp: the sound of YouTube's songs, and its lists when youtube.js can't
//! get them (src/lib/youtube-provider.ts decides which is asked).
//!
//! On computers the program isn't part of the app. The first time it is
//! needed, its official release is downloaded from GitHub into the app's data
//! folder and checked against the release's published SHA-256. On Android it
//! runs in the app's own Python (android/YtDlp.kt), and only its answers come
//! here.

use super::*;

#[cfg(desktop)]
pub use program::{address, keep_in, playlist, search, videos};

#[cfg(mobile)]
mod program {
    use super::*;
    const NOT_HERE: &str = "yt-dlp isn't run from here on phones";

    pub async fn search(_query: &str, _limit: usize) -> Result<Vec<MusicTrack>, String> {
        Err(NOT_HERE.to_owned())
    }
    pub async fn playlist(_id: &str, _limit: usize) -> Result<Vec<MusicTrack>, String> {
        Err(NOT_HERE.to_owned())
    }
    pub async fn videos(_id: &str, _limit: usize) -> Result<Vec<Value>, String> {
        Err(NOT_HERE.to_owned())
    }
    pub async fn address(_id: &str) -> Result<String, String> {
        Err(NOT_HERE.to_owned())
    }
}
#[cfg(mobile)]
pub use program::{address, playlist, search, videos};

/// YouTube gives its audio files out in parts only.
const PART: usize = 1024 * 1024;
const MAX_SONG_BYTES: usize = 80 * 1024 * 1024;
const STALLED: Duration = Duration::from_secs(30);

pub fn tracks<'a>(entries: impl Iterator<Item = &'a Value>) -> Vec<MusicTrack> {
    dedupe_tracks(entries.filter_map(map_entry).collect())
}

fn map_entry(entry: &Value) -> Option<MusicTrack> {
    if text(entry, "live_status").is_some_and(|live| live == "is_live" || live == "is_upcoming") {
        return None;
    }
    let id = text(entry, "id").filter(|id| youtube::valid_video_id(id))?;
    let (artist, title) = youtube::artist_and_title(&text(entry, "title")?, &text(entry, "channel").unwrap_or_default());
    Some(MusicTrack {
        artwork: Some(format!("https://i.ytimg.com/vi/{id}/hqdefault.jpg")),
        id: format!("{SOURCE_YOUTUBE}:{id}"),
        source: SOURCE_YOUTUBE.to_owned(),
        title,
        artist,
        album: None,
        duration_seconds: positive_duration(entry, "duration"),
        full_length: true,
        explicit: false,
        extra: None,
        anime: None,
        downloadable: false,
    })
}

/// The whole length in `bytes 0-1048575/3848011`.
fn whole_length(range: &str) -> Option<usize> {
    range.rsplit_once('/')?.1.trim().parse().ok()
}

/// Only YouTube's own file servers.
fn audio_address(raw: &str) -> Option<String> {
    let url = Url::parse(&https_url(raw)?).ok()?;
    (url.port().is_none() && url.host_str()?.ends_with(".googlevideo.com")).then(|| url.into())
}

/// The whole song at an address yt-dlp found, with its type.
pub async fn audio(address: &str) -> Result<(String, Vec<u8>), String> {
    let url = audio_address(address).ok_or_else(|| "Unsupported audio address".to_owned())?;
    let client = reqwest::Client::builder()
        .https_only(true)
        .connect_timeout(CONNECT_TIMEOUT)
        .read_timeout(STALLED)
        .redirect(https_redirects())
        // The address only works from where yt-dlp asked, which is IPv4 too.
        .local_address(std::net::IpAddr::V4(std::net::Ipv4Addr::UNSPECIFIED))
        .build()
        .map_err(|error| error.to_string())?;
    let ask = async |from: usize, to: usize| {
        let range = format!("bytes={from}-{to}");
        let send = || client.get(&url).header(reqwest::header::RANGE, range.as_str()).send();
        let response = match send().await {
            Ok(response) => response,
            // One lost connection needn't cost the whole song.
            Err(_) => send().await.map_err(|error| error.without_url().to_string())?,
        };
        if response.status() == reqwest::StatusCode::FORBIDDEN {
            // src/lib/ytdlp.ts looks for these last words.
            return Err("YouTube refused part of the song at this address".to_owned());
        }
        Ok(response)
    };
    // Some addresses only give the first part. Better known before fetching it.
    ask(PART, PART + 1).await?;
    let mut song = Vec::new();
    loop {
        let response = ask(song.len(), song.len() + PART - 1).await?;
        if response.status() != reqwest::StatusCode::PARTIAL_CONTENT {
            return Err(format!("YouTube's audio answered HTTP {}", response.status().as_u16()));
        }
        let mime = content_type(&response);
        let length = response.headers().get(reqwest::header::CONTENT_RANGE).and_then(|range| range.to_str().ok()).and_then(whole_length);
        let length = length.filter(|length| *length <= MAX_SONG_BYTES).ok_or_else(|| "This song is too large".to_owned())?;
        let part = read_limited(response, PART).await?;
        if part.is_empty() || !mime.starts_with("audio/") {
            return Err("YouTube didn't answer with a song".to_owned());
        }
        song.extend_from_slice(&part);
        if song.len() >= length {
            return Ok((mime, song));
        }
    }
}

#[cfg(desktop)]
mod program {
    use super::*;
    use sha2::{Digest, Sha256};
    use std::path::{Path, PathBuf};
    use std::process::Stdio;
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::time::SystemTime;

    const RELEASE: &str = "https://github.com/yt-dlp/yt-dlp/releases/latest/download";
    const MAX_PROGRAM_BYTES: usize = 100 * 1024 * 1024;
    const ANSWER_TIME: Duration = Duration::from_secs(25);
    const DAY: Duration = Duration::from_secs(24 * 60 * 60);

    const ASSET: &str = if cfg!(windows) {
        "yt-dlp.exe"
    } else if cfg!(target_os = "macos") {
        "yt-dlp_macos"
    } else if cfg!(target_arch = "aarch64") {
        "yt-dlp_linux_aarch64"
    } else {
        "yt-dlp_linux"
    };

    static FOLDER: OnceLock<PathBuf> = OnceLock::new();

    /// Where the program is kept; called once as the app starts.
    pub fn keep_in(data_folder: &Path) {
        let _ = FOLDER.set(data_folder.join("tools"));
    }

    fn path() -> Result<PathBuf, String> {
        let name = if cfg!(windows) { "yt-dlp.exe" } else { "yt-dlp" };
        FOLDER.get().map(|folder| folder.join(name)).ok_or_else(|| "yt-dlp has no folder yet".to_owned())
    }

    /// The hash listed for `asset` in the release's SHA2-256SUMS.
    fn listed_hash(sums: &str, asset: &str) -> Option<String> {
        sums.lines().find_map(|line| {
            let (hash, name) = line.split_once(char::is_whitespace)?;
            let name = name.trim().trim_start_matches('*');
            (name == asset && hash.len() == 64 && hash.bytes().all(|byte| byte.is_ascii_hexdigit())).then(|| hash.to_ascii_lowercase())
        })
    }

    fn hash(bytes: &[u8]) -> String {
        Sha256::digest(bytes).iter().map(|byte| format!("{byte:02x}")).collect()
    }

    fn client() -> Result<reqwest::Client, String> {
        reqwest::Client::builder()
            .user_agent(UA)
            .https_only(true)
            .connect_timeout(CONNECT_TIMEOUT)
            .read_timeout(STALLED)
            .redirect(https_redirects())
            .build()
            .map_err(|error| error.to_string())
    }

    async fn fetch(name: &str, limit: usize) -> Result<Vec<u8>, String> {
        let response = client()?.get(format!("{RELEASE}/{name}")).send().await.map_err(|error| error.without_url().to_string())?;
        if !response.status().is_success() {
            return Err(format!("{name}: HTTP {}", response.status().as_u16()));
        }
        read_limited(response, limit).await
    }

    /// Downloads the latest release unless the copy here already is it.
    async fn install() -> Result<(), String> {
        let path = path()?;
        let sums = String::from_utf8(fetch("SHA2-256SUMS", 64 * 1024).await?).map_err(|error| error.to_string())?;
        let wanted = listed_hash(&sums, ASSET).ok_or_else(|| format!("No published hash for {ASSET}"))?;
        if std::fs::read(&path).is_ok_and(|bytes| hash(&bytes) == wanted) {
            // Still the latest: don't ask again for a while.
            let _ = std::fs::File::options().write(true).open(&path).and_then(|file| file.set_modified(SystemTime::now()));
            return Ok(());
        }
        let bytes = fetch(ASSET, MAX_PROGRAM_BYTES).await?;
        if hash(&bytes) != wanted {
            return Err(format!("{ASSET} doesn't match its published hash"));
        }
        let failed = |error: std::io::Error| error.to_string();
        std::fs::create_dir_all(path.parent().expect("inside a folder")).map_err(failed)?;
        let part = path.with_extension("part");
        std::fs::write(&part, &bytes).map_err(failed)?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&part, std::fs::Permissions::from_mode(0o755)).map_err(failed)?;
        }
        std::fs::rename(&part, &path).map_err(failed)
    }

    /// Downloads or updates the program without holding anyone up.
    fn install_in_background() {
        static RUNNING: AtomicBool = AtomicBool::new(false);
        if RUNNING.swap(true, Ordering::SeqCst) {
            return;
        }
        tokio::spawn(async {
            if let Err(error) = install().await {
                eprintln!("yt-dlp could not be downloaded: {error}");
            }
            RUNNING.store(false, Ordering::SeqCst);
        });
    }

    async fn run(arguments: &[&str]) -> Result<String, String> {
        let path = path()?;
        let Ok(details) = std::fs::metadata(&path) else {
            install_in_background();
            return Err("yt-dlp is being downloaded".to_owned());
        };
        let mut command = tokio::process::Command::new(&path);
        command
            .args(["--ignore-config", "--no-warnings", "--no-cache-dir", "--no-playlist", "--force-ipv4", "--encoding", "utf-8"])
            .args(arguments)
            .env_remove("YOUTUBE_API_KEY")
            .env_remove("GOOGLE_CLIENT_SECRET")
            .stdin(Stdio::null())
            .kill_on_drop(true);
        // No console window.
        #[cfg(windows)]
        command.creation_flags(0x0800_0000);
        let answer = match tokio::time::timeout(ANSWER_TIME, command.output()).await {
            Err(_) => Err("yt-dlp took too long".to_owned()),
            Ok(Err(error)) => Err(format!("yt-dlp could not start: {error}")),
            Ok(Ok(output)) if !output.status.success() => {
                let said = String::from_utf8_lossy(&output.stderr);
                Err(format!("yt-dlp: {}", said.lines().last().unwrap_or("failed").chars().take(200).collect::<String>()))
            }
            Ok(Ok(output)) => Ok(String::from_utf8_lossy(&output.stdout).into_owned()),
        };
        // YouTube changes often: an old copy that fails is replaced sooner.
        let age = details.modified().ok().and_then(|at| at.elapsed().ok()).unwrap_or_default();
        if age > if answer.is_err() { DAY } else { DAY * 7 } {
            install_in_background();
        }
        answer
    }

    async fn entries(address: &str, limit: usize) -> Result<Vec<Value>, String> {
        let answer = run(&["--flat-playlist", "--playlist-end", &limit.to_string(), "--dump-single-json", "--", address]).await?;
        let value: Value = serde_json::from_str(&answer).map_err(|_| "yt-dlp returned malformed JSON".to_owned())?;
        Ok(array(&value, "entries").to_vec())
    }

    async fn list(address: &str, limit: usize) -> Result<Vec<MusicTrack>, String> {
        Ok(super::tracks(entries(address, limit).await?.iter()))
    }

    fn playlist_address(id: &str) -> Result<String, String> {
        if !crate::music::playlist::valid_playlist_id(id) {
            return Err("Invalid playlist".to_owned());
        }
        Ok(format!("https://www.youtube.com/playlist?list={id}"))
    }

    pub async fn search(query: &str, limit: usize) -> Result<Vec<MusicTrack>, String> {
        list(&format!("ytsearch{limit}:{query}"), limit).await
    }

    pub async fn playlist(id: &str, limit: usize) -> Result<Vec<MusicTrack>, String> {
        list(&playlist_address(id)?, limit).await
    }

    /// A playlist's videos as yt-dlp gives them, for the YouTube series.
    pub async fn videos(id: &str, limit: usize) -> Result<Vec<Value>, String> {
        entries(&playlist_address(id)?, limit).await
    }

    /// Where the song's file is, for a few hours and this connection only.
    pub async fn address(id: &str) -> Result<String, String> {
        let page = format!("https://www.youtube.com/watch?v={id}");
        let answer = run(&[
            "--format",
            "140/bestaudio[ext=m4a][protocol^=http]/bestaudio[protocol^=http]",
            "--extractor-args",
            "youtube:skip=hls,dash",
            "--get-url",
            "--",
            &page,
        ])
        .await?;
        answer.lines().find_map(https_url).ok_or_else(|| "yt-dlp found no audio".to_owned())
    }

    #[cfg(test)]
    mod tests {
        use super::*;
        use serde_json::json;

        #[test]
        fn finds_the_published_hash() {
            let hash = "AB".repeat(32);
            let sums = format!("{}  yt-dlp\n{hash}  yt-dlp.exe\nnothash  yt-dlp_linux\n", "0".repeat(64));
            assert_eq!(listed_hash(&sums, "yt-dlp.exe"), Some("ab".repeat(32)));
            assert_eq!(listed_hash(&sums, "yt-dlp_linux"), None);
            assert_eq!(listed_hash(&sums, "other"), None);
        }

        #[test]
        fn takes_only_youtubes_audio_servers() {
            assert!(audio_address("https://rr5---sn-u14g55-cg.googlevideo.com/videoplayback?x=1").is_some());
            for bad in ["http://a.googlevideo.com/x", "https://googlevideo.com.evil.example/x", "https://evil-googlevideo.com/x", "https://a.googlevideo.com:8080/x"] {
                assert!(audio_address(bad).is_none(), "{bad}");
            }
        }

        #[test]
        fn reads_the_whole_length() {
            assert_eq!(whole_length("bytes 0-1048575/3848011"), Some(3_848_011));
            assert_eq!(whole_length("bytes 0-1048575/*"), None);
        }

        #[test]
        fn maps_search_entries() {
            let entry = json!({"id": "dQw4w9WgXcQ", "title": "LiSA - Gurenge (Official Video)", "channel": "LiSA", "duration": 237});
            let track = map_entry(&entry).unwrap();
            assert_eq!((track.id.as_str(), track.artist.as_str(), track.title.as_str()), ("youtube:dQw4w9WgXcQ", "LiSA", "Gurenge"));
            assert_eq!(track.duration_seconds, Some(237.0));
            assert!(map_entry(&json!({"id": "UCbjBkkDM2rdUa5sXJlFxVFg", "title": "A channel"})).is_none());
            assert!(map_entry(&json!({"id": "dQw4w9WgXcQ", "title": "Live", "live_status": "is_live"})).is_none());
        }

        /// Run with --ignored and KUROGANE_TOOLS_PARENT, the folder to keep it in.
        #[tokio::test]
        #[ignore = "downloads yt-dlp and asks YouTube"]
        async fn live_ytdlp() {
            keep_in(Path::new(&std::env::var("KUROGANE_TOOLS_PARENT").unwrap()));
            install().await.unwrap();
            let found = search("عمرو دياب تملي معاك", 5).await.unwrap();
            println!("{:?}", found.iter().map(|track| (&track.artist, &track.title)).collect::<Vec<_>>());
            assert!(!found.is_empty());
            let (mime, song) = super::super::audio(&address("TqyfmFaZlqw").await.unwrap()).await.unwrap();
            println!("{mime} {} bytes", song.len());
            assert!(song.len() > 3_000_000);
            assert!(playlist("PL4fGSI1pDJn6t3TXLGiiJdD-sZbrG3tG0", 10).await.unwrap().len() > 5);
        }
    }
}
