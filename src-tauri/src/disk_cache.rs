//! Answers kept on the device between starts: posters, the catalogue's first
//! pages and artwork lookups. They used to live only in memory, so every start
//! downloaded all of them again before Home showed anything.
//!
//! Each shelf is a folder with a size limit; what was used longest ago goes
//! first. Everything here can be downloaded again, so a failure is a miss and
//! never an error. Nothing personal belongs here: only what a provider shows
//! to everyone.

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::OnceLock;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

const MIB: u64 = 1024 * 1024;
/// A small file still takes a whole block on the disk.
const BLOCK: u64 = 4096;
/// Using a file marks it as used at most this often, to spare the disk.
const TOUCH_EVERY: Duration = Duration::from_secs(12 * 60 * 60);

static ROOT: OnceLock<PathBuf> = OnceLock::new();

/// Where the shelves go. Until this is called nothing is kept (the setup
/// window, the tests).
pub(crate) fn keep_in(folder: &Path) {
    let _ = ROOT.set(folder.join("kept"));
}

pub(crate) struct Shelf {
    name: &'static str,
    max_bytes: u64,
    /// Bytes added since the last tidying; the first addition always tidies.
    added: AtomicU64,
}

/// Posters and covers: about 2,500 of them on a computer.
pub(crate) static IMAGES: Shelf = Shelf::new("images", if cfg!(mobile) { 48 * MIB } else { 96 * MIB });
/// What Home and the first page of Browse show.
pub(crate) static CATALOG: Shelf = Shelf::new("catalog", 4 * MIB);
/// Which Kitsu title an anime is, its metadata and its episodes' pictures.
pub(crate) static ARTWORK: Shelf = Shelf::new("artwork", 12 * MIB);

pub(crate) struct Kept {
    pub body: Vec<u8>,
    pub age: Duration,
}

impl Shelf {
    const fn new(name: &'static str, max_bytes: u64) -> Self {
        Self { name, max_bytes, added: AtomicU64::new(u64::MAX / 2) }
    }

    fn folder(&self) -> Option<PathBuf> {
        ROOT.get().map(|root| root.join(self.name))
    }

    /// For small files; larger ones go through [`Shelf::get`].
    pub fn get_now(&self, key: &str, max_age: Duration) -> Option<Kept> {
        read(&self.folder()?, key, max_age)
    }

    /// The kept answer, read away from the threads that run requests.
    pub async fn get(&'static self, key: &str, max_age: Duration) -> Option<Kept> {
        let folder = self.folder()?;
        let key = key.to_owned();
        tauri::async_runtime::spawn_blocking(move || read(&folder, &key, max_age)).await.ok()?
    }

    /// Keeps an answer in the background; nobody waits for the disk.
    pub fn put(&'static self, key: &str, body: Vec<u8>) {
        let Some(folder) = self.folder() else { return };
        let key = key.to_owned();
        tauri::async_runtime::spawn_blocking(move || {
            let Ok(size) = write(&folder, &key, &body) else { return };
            let added = self.added.fetch_add(size, Ordering::Relaxed).saturating_add(size);
            if added >= self.max_bytes / 10 {
                self.added.store(0, Ordering::Relaxed);
                tidy(&folder, self.max_bytes);
            }
        });
    }
}

/// FNV-1a. The file holds its whole key too, so a collision is only a miss.
fn file_name(key: &str) -> String {
    let hash = key.bytes().fold(0xcbf2_9ce4_8422_2325_u64, |hash, byte| {
        (hash ^ u64::from(byte)).wrapping_mul(0x0000_0100_0000_01b3)
    });
    format!("{hash:016x}")
}

fn unix_seconds() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |since| since.as_secs())
}

/// A file is: when it was kept (8 bytes), the key's length (4), the key, the answer.
const HEADER: usize = 12;

fn read(folder: &Path, key: &str, max_age: Duration) -> Option<Kept> {
    let path = folder.join(file_name(key));
    let mut body = std::fs::read(&path).ok()?;
    let kept_at = u64::from_le_bytes(body.get(..8)?.try_into().ok()?);
    let key_length = u32::from_le_bytes(body.get(8..HEADER)?.try_into().ok()?) as usize;
    let start = HEADER.checked_add(key_length)?;
    if body.get(HEADER..start)? != key.as_bytes() {
        return None;
    }
    // A clock that was set back makes the age unknown: ask again.
    let age = Duration::from_secs(unix_seconds().checked_sub(kept_at)?);
    if age > max_age {
        let _ = std::fs::remove_file(&path);
        return None;
    }
    mark_used(&path);
    body.drain(..start);
    Some(Kept { body, age })
}

/// The file's own time says when it was last used; tidying goes by it.
fn mark_used(path: &Path) {
    let recent = std::fs::metadata(path)
        .and_then(|details| details.modified())
        .is_ok_and(|used| used.elapsed().is_ok_and(|ago| ago < TOUCH_EVERY));
    if !recent {
        let _ = std::fs::File::options()
            .write(true)
            .open(path)
            .and_then(|file| file.set_modified(SystemTime::now()));
    }
}

/// Written beside its place and then moved there, so closing the app midway
/// never leaves half an answer. Returns the space it takes.
fn write(folder: &Path, key: &str, body: &[u8]) -> std::io::Result<u64> {
    static PART: AtomicU64 = AtomicU64::new(0);
    std::fs::create_dir_all(folder)?;
    let mut content = Vec::with_capacity(HEADER + key.len() + body.len());
    content.extend_from_slice(&unix_seconds().to_le_bytes());
    content.extend_from_slice(&(key.len() as u32).to_le_bytes());
    content.extend_from_slice(key.as_bytes());
    content.extend_from_slice(body);
    let part = folder.join(format!("{}.part", PART.fetch_add(1, Ordering::Relaxed)));
    let moved = std::fs::write(&part, &content)
        .and_then(|()| std::fs::rename(&part, folder.join(file_name(key))));
    if moved.is_err() {
        let _ = std::fs::remove_file(&part);
    }
    moved.map(|()| (content.len() as u64).max(BLOCK))
}

/// Brings a folder that is over its limit down to nine tenths of it, so the
/// next few additions don't tidy again.
fn tidy(folder: &Path, max_bytes: u64) {
    let mut files: Vec<(SystemTime, u64, PathBuf)> = std::fs::read_dir(folder)
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|entry| {
            let details = entry.metadata().ok().filter(|details| details.is_file())?;
            Some((details.modified().ok()?, details.len().max(BLOCK), entry.path()))
        })
        .collect();
    let mut total: u64 = files.iter().map(|(_, size, _)| size).sum();
    if total <= max_bytes {
        return;
    }
    files.sort();
    for (_, size, path) in files {
        if total <= max_bytes / 10 * 9 {
            break;
        }
        if std::fs::remove_file(path).is_ok() {
            total -= size;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const DAY: Duration = Duration::from_secs(24 * 60 * 60);

    struct Scratch(PathBuf);
    impl Scratch {
        fn new(name: &str) -> Self {
            let path = std::env::temp_dir().join(format!("kurogane-disk-cache-{name}-{}", std::process::id()));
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

    fn used_ago(folder: &Path, key: &str, ago: Duration) {
        std::fs::File::options()
            .write(true)
            .open(folder.join(file_name(key)))
            .and_then(|file| file.set_modified(SystemTime::now() - ago))
            .unwrap();
    }

    #[test]
    fn returns_what_was_kept_under_the_same_key_only() {
        let scratch = Scratch::new("keys");
        write(&scratch.0, "poster", b"first").unwrap();
        write(&scratch.0, "poster", b"second").unwrap();
        assert_eq!(read(&scratch.0, "poster", DAY).unwrap().body, b"second");
        assert!(read(&scratch.0, "another", DAY).is_none());
        // Two keys with one file name: the key inside decides.
        std::fs::rename(scratch.0.join(file_name("poster")), scratch.0.join(file_name("another"))).unwrap();
        assert!(read(&scratch.0, "another", DAY).is_none());
    }

    #[test]
    fn an_answer_past_its_age_is_a_miss_and_goes() {
        let scratch = Scratch::new("age");
        write(&scratch.0, "home", b"old").unwrap();
        let path = scratch.0.join(file_name("home"));
        let mut content = std::fs::read(&path).unwrap();
        content[..8].copy_from_slice(&(unix_seconds() - 2 * 24 * 60 * 60).to_le_bytes());
        std::fs::write(&path, content).unwrap();
        assert!(read(&scratch.0, "home", DAY * 3).unwrap().age >= DAY * 2);
        assert!(read(&scratch.0, "home", DAY).is_none());
        assert!(!path.exists());
    }

    #[test]
    fn a_damaged_file_is_a_miss() {
        let scratch = Scratch::new("damaged");
        std::fs::write(scratch.0.join(file_name("home")), b"short").unwrap();
        assert!(read(&scratch.0, "home", DAY).is_none());
        let mut content = unix_seconds().to_le_bytes().to_vec();
        content.extend_from_slice(&u32::MAX.to_le_bytes());
        std::fs::write(scratch.0.join(file_name("home")), content).unwrap();
        assert!(read(&scratch.0, "home", DAY).is_none());
    }

    #[test]
    fn tidying_removes_what_was_used_longest_ago() {
        let scratch = Scratch::new("tidy");
        for (key, days) in [("a", 3_u32), ("b", 1), ("c", 2)] {
            write(&scratch.0, key, &[0; 10_000]).unwrap();
            used_ago(&scratch.0, key, DAY * days);
        }
        tidy(&scratch.0, 40_000);
        assert!(read(&scratch.0, "a", DAY).is_some(), "under the limit nothing goes");
        // Reading it made "a" the last one used.
        tidy(&scratch.0, 25_000);
        assert!(read(&scratch.0, "a", DAY).is_some());
        assert!(read(&scratch.0, "b", DAY).is_some());
        assert!(read(&scratch.0, "c", DAY).is_none());
    }

    #[test]
    fn nothing_is_kept_without_a_folder() {
        assert!(IMAGES.get_now("poster", DAY).is_none());
        IMAGES.put("poster", b"bytes".to_vec());
    }
}
