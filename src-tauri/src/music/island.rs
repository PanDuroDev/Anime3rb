//! The desktop "Dynamic Island": a small always-on-top window at the top
//! centre of the screen that shows the song while the app is in the
//! background.
//!
//! Rust owns the window. Managing it from the page through Tauri's window and
//! event commands hung on Windows (once a second window existed, every
//! window and event call from the page stopped answering), so the page only
//! calls the commands below: the main window says what to show, the island
//! window asks for it, and the island's buttons come back to the main window
//! as an event sent from here.

use serde_json::Value;
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, LogicalSize, Manager, PhysicalPosition, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

pub const LABEL: &str = "music-island";
const COMMAND_EVENT: &str = "music-island-command";
const COMPACT: (f64, f64) = (340.0, 46.0);
const EXPANDED: (f64, f64) = (420.0, 156.0);
const TOP: f64 = 10.0;

#[derive(Default)]
struct Island {
    /// What the island shows; `None` while nothing plays.
    state: Option<Value>,
    shown: bool,
    expanded: bool,
}

static ISLAND: Mutex<Island> = Mutex::new(Island { state: None, shown: false, expanded: false });

fn lock() -> std::sync::MutexGuard<'static, Island> {
    ISLAND.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

fn window(app: &AppHandle) -> Result<WebviewWindow, String> {
    if let Some(window) = app.get_webview_window(LABEL) {
        return Ok(window);
    }
    let builder = WebviewWindowBuilder::new(app, LABEL, WebviewUrl::App("island.html".into()))
        .title("Anime3rb Now Playing")
        .inner_size(COMPACT.0, COMPACT.1)
        .decorations(false)
        .shadow(false)
        .resizable(false)
        .skip_taskbar(true)
        .always_on_top(true)
        .visible_on_all_workspaces(true)
        .focused(false)
        .focusable(false)
        // Created visible: WebView2 doesn't start pages in windows created
        // hidden reliably (Tauri issue #15652). It is hidden right after.
        .visible(true);
    // WebView2 draws transparent windows; elsewhere the pill sits on black.
    #[cfg(target_os = "windows")]
    let builder = builder.transparent(true);
    #[cfg(not(target_os = "windows"))]
    let builder = builder.background_color(tauri::window::Color(0, 0, 0, 255));
    let window = builder.build().map_err(|error| error.to_string())?;
    let _ = window.hide();
    Ok(window)
}

/// Top centre of the screen the app is on.
fn place(app: &AppHandle, window: &WebviewWindow, expanded: bool) {
    let (width, height) = if expanded { EXPANDED } else { COMPACT };
    let _ = window.set_size(LogicalSize::new(width, height));
    let monitor = app
        .get_webview_window("main")
        .and_then(|main| main.current_monitor().ok().flatten())
        .or_else(|| window.primary_monitor().ok().flatten());
    if let Some(monitor) = monitor {
        let scale = monitor.scale_factor();
        let x = monitor.position().x + ((monitor.size().width as f64 - width * scale) / 2.0).round() as i32;
        let y = monitor.position().y + (TOP * scale).round() as i32;
        let _ = window.set_position(PhysicalPosition::new(x, y));
    }
}

/// From the main window: what to show, and whether the island is wanted.
#[tauri::command]
pub async fn music_island_set(app: AppHandle, state: Option<Value>, show: bool) -> Result<(), String> {
    let (was_shown, expanded) = {
        let mut island = lock();
        island.state = state;
        let was = island.shown;
        island.shown = show;
        if show && !was {
            island.expanded = false;
        }
        (was, island.expanded)
    };
    if show && !was_shown {
        let window = window(&app)?;
        place(&app, &window, expanded);
        window.show().map_err(|error| error.to_string())?;
    } else if !show
        && was_shown
        && let Some(window) = app.get_webview_window(LABEL)
    {
        let _ = window.hide();
    }
    Ok(())
}

/// From the island window: what to show now.
#[tauri::command]
pub fn music_island_state() -> Option<Value> {
    lock().state.clone()
}

/// From the island window: a button was used. Sizing is handled here; the
/// rest goes to the main window, which plays the music.
#[tauri::command]
pub async fn music_island_command(app: AppHandle, command: Value) -> Result<(), String> {
    if let Some(name) = command.as_str() {
        if name == "expand" || name == "collapse" {
            let expanded = name == "expand";
            let shown = {
                let mut island = lock();
                island.expanded = expanded;
                island.shown
            };
            if shown && let Some(window) = app.get_webview_window(LABEL) {
                place(&app, &window, expanded);
            }
            return Ok(());
        }
        if name == "open" {
            // Back to the app, from here: the page's window calls are what hung.
            if let Some(main) = app.get_webview_window("main") {
                let _ = main.unminimize();
                let _ = main.show();
                let _ = main.set_focus();
            }
        }
        if name == "dismiss" {
            if let Some(window) = app.get_webview_window(LABEL) {
                let _ = window.hide();
            }
            lock().shown = false;
        }
    }
    app.emit_to("main", COMMAND_EVENT, command).map_err(|error| error.to_string())
}
