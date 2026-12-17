// Lets the app's own controls replace YouTube's in the episodes of the YouTube
// provider. The page cannot reach into another site's frame, so this script runs
// in all of them and acts only in the one the app names (youtube-frame.js).

use tauri::Runtime;
use tauri::plugin::{Builder, TauriPlugin};

pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("youtube-frame")
        .js_init_script_on_all_frames(include_str!("youtube-frame.js"))
        .build()
}
