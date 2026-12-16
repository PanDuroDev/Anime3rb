// Local backup files are plain JSON chosen by the user. Reading is size-capped so
// a huge file cannot be loaded into memory before the frontend validates it.
//
// On Android the dialog returns content:// URIs, which std::fs cannot open, so
// export and import always failed there. The fs plugin opens both plain paths
// and those URIs.

use std::io::{Read, Write};
use std::str::FromStr;

use tauri::{AppHandle, Runtime};
use tauri_plugin_fs::{FilePath, FsExt, OpenOptions};

// The same as BACKUP_MAX_BYTES in src/lib/backup.ts.
const MAX_BACKUP_BYTES: u64 = 8 * 1024 * 1024;

fn backup_location(path: &str) -> FilePath {
    // FilePath parses content:// and file:// as URLs and anything else as a path.
    match FilePath::from_str(path) {
        Ok(location) => location,
        Err(never) => match never {},
    }
}

/// Reads at most MAX_BACKUP_BYTES, so an oversized file is rejected without
/// loading it all.
fn read_capped(reader: impl Read) -> Result<String, String> {
    let mut bytes = Vec::new();
    reader
        .take(MAX_BACKUP_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(|error| format!("Could not read that file: {error}"))?;
    if bytes.len() as u64 > MAX_BACKUP_BYTES {
        return Err("That file is too large to be an Anime3rb backup.".into());
    }
    String::from_utf8(bytes).map_err(|_| "That file is not an Anime3rb backup.".into())
}

#[tauri::command]
pub fn backup_read<R: Runtime>(app: AppHandle<R>, path: String) -> Result<String, String> {
    let mut options = OpenOptions::new();
    options.read(true);
    let file = app
        .fs()
        .open(backup_location(&path), options)
        .map_err(|error| format!("Could not open that file: {error}"))?;
    read_capped(file)
}

#[tauri::command]
pub fn backup_write<R: Runtime>(app: AppHandle<R>, path: String, contents: String) -> Result<(), String> {
    let mut options = OpenOptions::new();
    options.write(true).create(true).truncate(true);
    let mut file = app
        .fs()
        .open(backup_location(&path), options)
        .map_err(|error| format!("Could not save the backup: {error}"))?;
    file.write_all(contents.as_bytes())
        .and_then(|()| file.flush())
        .map_err(|error| format!("Could not save the backup: {error}"))
}

#[cfg(test)]
mod tests {
    use super::{backup_location, read_capped, MAX_BACKUP_BYTES};
    use tauri_plugin_fs::FilePath;

    #[test]
    fn android_content_uris_are_opened_as_uris_and_paths_as_paths() {
        assert!(matches!(
            backup_location("content://com.android.providers.downloads.documents/document/42"),
            FilePath::Url(_)
        ));
        assert!(matches!(backup_location("C:\\Users\\me\\anime3rb-backup.json"), FilePath::Path(_)));
        assert!(matches!(backup_location("/home/me/anime3rb-backup.json"), FilePath::Path(_)));
    }

    #[test]
    fn reads_are_capped_and_must_be_text() {
        assert_eq!(read_capped(&b"{\"version\":1}"[..]).unwrap(), "{\"version\":1}");
        let oversized = vec![b' '; MAX_BACKUP_BYTES as usize + 1];
        assert!(read_capped(&oversized[..]).unwrap_err().contains("too large"));
        assert!(read_capped(&[0xff, 0xfe][..]).unwrap_err().contains("not an Anime3rb backup"));
    }
}
