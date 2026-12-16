// Prevents additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    // Silent setup and uninstall runs must not create a window or a webview.
    if let Some(code) = kurogane_app_lib::installer::run_silent_mode() {
        std::process::exit(code);
    }
    kurogane_app_lib::run()
}
