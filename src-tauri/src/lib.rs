mod backup;
pub mod installer;
// Provider-neutral contracts and registry used by the content command dispatch.
mod providers;
mod provider_reliability;
pub(crate) mod scrape;
mod skips;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let installer_mode = installer::launch_mode() != "app";
    let mut builder = tauri::Builder::default();

    // Register single-instance first so Windows forwards protocol launches to
    // the already-running application and its deep-link listener. The setup and
    // uninstall windows must never be absorbed by a running app instance.
    #[cfg(desktop)]
    {
        if !installer_mode {
            builder = builder.plugin(tauri_plugin_single_instance::init(|_app, _argv, _cwd| {}));
        }
    }

    builder
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .setup(move |_app| {
            #[cfg(desktop)]
            {
                if installer_mode {
                    installer::style_window(_app);
                } else {
                    #[cfg(windows)]
                    {
                        use tauri::Manager;
                        if let Some(window) = _app.get_webview_window("main") {
                            installer::round_corners(&window);
                        }
                    }
                }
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
            scrape::subtitle_track,
            scrape::image,
            providers::provider_registry,
            providers::provider_health,
            providers::cno::cno_media,
            skips::skips,
            backup::backup_read,
            backup::backup_write,
            installer::installer_info,
            installer::installer_close,
            installer::installer_install,
            installer::installer_uninstall
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
