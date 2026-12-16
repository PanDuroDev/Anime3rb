//! The app was first called Anime3rb and kept its data in folders named after
//! its old identifier. The first start under the new one takes them over.
use std::{
    path::{Path, PathBuf},
    thread,
    time::Duration,
};

pub const IDENTIFIER: &str = "app.kurogane.player";
pub const OLD_IDENTIFIER: &str = "app.anime3rb.player";

/// Call before any window exists: the webview makes the new folder.
/// Development copies leave the installed app's data alone.
pub fn take_over(identifier: &str) {
    if cfg!(debug_assertions) || identifier != IDENTIFIER {
        return;
    }
    for base in data_folders() {
        move_folder(&base.join(OLD_IDENTIFIER), &base.join(IDENTIFIER));
    }
}

fn data_folders() -> Vec<PathBuf> {
    let folder = |key: &str| std::env::var_os(key).filter(|value| !value.is_empty()).map(PathBuf::from);
    if cfg!(windows) {
        ["LOCALAPPDATA", "APPDATA"].into_iter().filter_map(folder).collect()
    } else if cfg!(target_os = "linux") {
        let home = |path: &str| folder("HOME").map(|home| home.join(path));
        [
            folder("XDG_DATA_HOME").or_else(|| home(".local/share")),
            folder("XDG_CONFIG_HOME").or_else(|| home(".config")),
        ]
        .into_iter()
        .flatten()
        .collect()
    } else {
        Vec::new()
    }
}

/// Never replaces a folder that is already there. The old app's webview can
/// hold its files for a moment after an update closed it, hence the retries.
fn move_folder(old: &Path, new: &Path) {
    for _ in 0..20 {
        if !old.is_dir() || new.exists() || std::fs::rename(old, new).is_ok() {
            return;
        }
        thread::sleep(Duration::from_millis(250));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn moves_the_old_folder_once_and_never_over_new_data() {
        let base = std::env::temp_dir().join(format!("kurogane-old-data-{}", std::process::id()));
        let (old, new) = (base.join("old"), base.join("new"));
        std::fs::create_dir_all(&old).unwrap();
        std::fs::write(old.join("history"), "first").unwrap();
        move_folder(&old, &new);
        assert_eq!(std::fs::read_to_string(new.join("history")).unwrap(), "first");
        assert!(!old.exists());

        std::fs::create_dir_all(&old).unwrap();
        std::fs::write(old.join("history"), "second").unwrap();
        move_folder(&old, &new);
        assert_eq!(std::fs::read_to_string(new.join("history")).unwrap(), "first");
        std::fs::remove_dir_all(&base).unwrap();
    }

    #[test]
    fn matches_the_configured_identifier() {
        let config: serde_json::Value = serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        assert_eq!(config["identifier"], IDENTIFIER);
    }
}
