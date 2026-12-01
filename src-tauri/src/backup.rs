// Local backup files are plain JSON chosen by the user. Reading is size-capped so
// a huge file cannot be loaded into memory before the frontend validates it.

use std::fs;

const MAX_BACKUP_BYTES: u64 = 4 * 1024 * 1024;

#[tauri::command]
pub fn backup_read(path: String) -> Result<String, String> {
    let metadata = fs::metadata(&path).map_err(|error| format!("Could not open that file: {error}"))?;
    if metadata.len() > MAX_BACKUP_BYTES {
        return Err("That file is too large to be an Anime3rb backup.".into());
    }
    fs::read_to_string(&path).map_err(|error| format!("Could not read that file: {error}"))
}

#[tauri::command]
pub fn backup_write(path: String, contents: String) -> Result<(), String> {
    fs::write(&path, contents).map_err(|error| format!("Could not save the backup: {error}"))
}
