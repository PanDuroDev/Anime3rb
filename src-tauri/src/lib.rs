mod backup;
mod scrape;
mod skips;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let mut builder = tauri::Builder::default();

    // Register single-instance first so Windows forwards protocol launches to
    // the already-running application and its deep-link listener.
    #[cfg(desktop)]
    {
        builder = builder.plugin(tauri_plugin_single_instance::init(|_app, _argv, _cwd| {}));
    }

    builder
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .setup(|_app| {
            #[cfg(desktop)]
            {
                _app.handle()
                    .plugin(tauri_plugin_updater::Builder::new().build())?;
                _app.handle().plugin(tauri_plugin_process::init())?;
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            scrape::home,
            scrape::search,
            scrape::browse,
            scrape::browse_filters,
            scrape::anime,
            scrape::anime_metadata,
            scrape::anime_schedule,
            scrape::filler_classifications,
            scrape::episode,
            scrape::episode_catalog_thumbnail,
            scrape::thumbnail_info,
            scrape::thumbnail_vtt,
            scrape::image,
            skips::skips,
            backup::backup_read,
            backup::backup_write
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
