mod backup;
mod disk_cache;
// Dailymotion's page of an episode, in a window of its own.
mod episode_page;
// Downloaded episodes: the files, their window and their playback.
mod episodes;
// The profile's copy in its person's own Google Drive.
mod google;
mod navigation_guard;
mod youtube_frame;
pub mod installer;
// Music tab: YouTube, Audius, AnimeThemes, Radio Browser and LRCLIB.
mod music;
mod old_data;
// Provider-neutral contracts and registry used by the content command dispatch.
mod provider_downloads;
mod providers;
mod provider_reliability;
pub(crate) mod scrape;
mod skips;
#[cfg(test)]
mod test_scratch;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let context: tauri::Context<tauri::Wry> = tauri::generate_context!();
    let installer_mode = installer::launch_mode() != "app";
    if installer_mode {
        // The setup window must not make the app's data folder: the first
        // start moves the old one there.
        // SAFETY: the process has no other threads yet.
        #[cfg(windows)]
        unsafe { std::env::set_var("WEBVIEW2_USER_DATA_FOLDER", std::env::temp_dir().join("kurogane-setup")) };
    } else {
        old_data::take_over(&context.config().identifier);
    }
    let mut builder = tauri::Builder::default();

    // Register single-instance first so Windows forwards protocol launches to
    // the already-running application and its deep-link listener. The setup and
    // uninstall windows must never be absorbed by a running app instance.
    #[cfg(desktop)]
    {
        if !installer_mode {
            builder = builder.plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| {
                // A second launch (an kurogane:// link, the Start menu) should
                // bring the running window forward, not just navigate behind.
                use tauri::Manager;
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.unminimize();
                    let _ = window.show();
                    let _ = window.set_focus();
                }
            }));
        }
    }

    // WebView2 and Android report main-frame navigations only. WKWebView also
    // reports iframe loads to this hook, which would block embedded players.
    #[cfg(not(any(target_os = "macos", target_os = "ios")))]
    {
        builder = builder.plugin(navigation_guard::init());
    }

    builder
        // Referer-locked video files (ArabSeed's own server) for <video>.
        .register_asynchronous_uri_scheme_protocol("stream", |ctx, request, responder| {
            let app = ctx.app_handle().clone();
            tauri::async_runtime::spawn(async move {
                // Episodes kept on the device play through the same protocol.
                if let Some(id) = episodes::requested_episode(request.uri().path()) {
                    responder.respond(episodes::episode_response(app, id, request).await);
                    return;
                }
                responder.respond(providers::embeds::stream_protocol_response(request).await);
            });
        })
        .plugin(youtube_frame::init())
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        // Used from Rust only (no JavaScript fs permissions are granted).
        .plugin(tauri_plugin_fs::init())
        .setup(move |_app| {
            // The setup window keeps nothing: it must not make the app's folder.
            if !installer_mode {
                use tauri::Manager;
                if let Ok(folder) = _app.path().app_cache_dir() {
                    disk_cache::keep_in(&folder);
                }
            }
            #[cfg(desktop)]
            {
                if installer_mode {
                    installer::style_window(_app);
                }
                use tauri::Manager;
                if let Ok(folder) = _app.path().app_local_data_dir() {
                    music::ytdlp::keep_in(&folder);
                }
                _app.handle()
                    .plugin(tauri_plugin_updater::Builder::new().build())?;
                // Linux has no installer that registers kurogane:// links for
                // an AppImage, so the app registers itself when it starts.
                #[cfg(target_os = "linux")]
                {
                    use tauri_plugin_deep_link::DeepLinkExt;
                    if let Err(error) = _app.deep_link().register_all() {
                        eprintln!("Unable to register kurogane:// links: {error}");
                    }
                }
                _app.handle().plugin(tauri_plugin_process::init())?;
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            scrape::home,
            scrape::search,
            scrape::browse,
            scrape::browse_filters,
            scrape::kept_catalog,
            scrape::anime,
            scrape::anime_metadata,
            scrape::anime_schedule,
            scrape::filler_classifications,
            scrape::episode,
            scrape::episode_catalog_thumbnail,
            scrape::downloads::episode_download_options,
            episodes::episode_download,
            episodes::episode_download_cancel,
            episodes::episode_file_check,
            episodes::episode_file_remove,
            episodes::episode_files_sweep,
            episodes::episode_stream,
            episode_page::episode_page_open,
            episode_page::episode_page_wish,
            episode_page::episode_page_close,
            episode_page::episode_page_place,
            episode_page::episode_page_run,
            provider_downloads::episode_save,
            provider_downloads::episode_save_cancel,
            scrape::thumbnail_info,
            scrape::thumbnail_vtt,
            scrape::subtitle_track,
            scrape::image,
            scrape::image_bytes,
            providers::provider_registry,
            providers::provider_health,
            providers::cno::cno_media,
            providers::embeds::stream_media,
            skips::skips,
            music::music_home,
            music::music_island_trace,
            music::island::music_island_set,
            music::island::music_island_state,
            music::island::music_island_command,
            music::music_search,
            music::music_youtube_request,
            music::music_youtube_names,
            music::music_youtube_audio,
            music::music_youtube_charts,
            music::music_ytdlp_list,
            music::music_ytdlp_tracks,
            music::music_stream,
            music::download::music_download,
            music::music_lyrics,
            music::music_anime_themes,
            music::music_image,
            backup::backup_read,
            backup::backup_write,
            google::google_available,
            google::google_connect,
            google::google_connect_cancel,
            google::google_person,
            google::google_forget,
            google::google_sync_read,
            google::google_sync_write,
            google::google_sync_delete,
            installer::installer_info,
            installer::installer_close,
            installer::installer_install,
            installer::installer_uninstall
        ])
        .run(context)
        .expect("error while running tauri application");
}
