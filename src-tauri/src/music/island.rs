//! The desktop "Dynamic Island": a small black pill at the top centre of the
//! screen that shows the song while the app is in the background, and opens
//! to the controls when hovered.
//!
//! Rust owns the window. Managing it from the page through Tauri's window and
//! event commands hung on Windows (once a second window existed, every
//! window and event call from the page stopped answering), so the page only
//! calls the commands below: the main window says what to show, the island
//! window asks for it, and the island's buttons come back to the main window
//! as an event sent from here.
//!
//! On Windows the window is transparent and keeps one size: the page grows
//! the pill inside it with an animation, as macOS does, instead of the window
//! jumping between sizes. Clicks pass through the transparent part: a loop
//! here follows the pointer and lets the window take the mouse only while the
//! pointer is over the pill. Elsewhere, without transparency, the window is
//! the pill and takes its size.
//!
//! Phones have no island (the system's own player shows the song): there
//! the commands do nothing, and the window code isn't built.

use serde_json::Value;
use std::sync::Mutex;
#[cfg(desktop)]
use std::time::Duration;
use tauri::AppHandle;
#[cfg(desktop)]
use tauri::{Emitter, LogicalSize, Manager, PhysicalPosition, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

pub const LABEL: &str = "music-island";
#[cfg(desktop)]
const COMMAND_EVENT: &str = "music-island-command";
/// The pill at rest and open, in logical pixels (island.css matches these).
#[cfg(desktop)]
const COMPACT: (f64, f64) = (230.0, 32.0);
#[cfg(desktop)]
const EXPANDED: (f64, f64) = (360.0, 150.0);
/// The transparent window holding the pill, with room for its spring and for
/// its shadow to fade out entirely (the window's edge would cut it).
#[cfg(desktop)]
const FRAME: (f64, f64) = (460.0, 208.0);
/// The gap above the pill. On Windows it is inside the window, which starts
/// at the screen's edge: with the pill against the window's own top edge, its
/// outline and round corners lost their first rows of pixels.
#[cfg(desktop)]
const TOP: f64 = 8.0;
#[cfg(desktop)]
const TRANSPARENT: bool = cfg!(target_os = "windows");
#[cfg(desktop)]
const FOLLOW_EVERY: Duration = Duration::from_millis(33);

#[derive(Default)]
#[cfg_attr(mobile, allow(dead_code))]
struct Island {
    /// What the island shows; `None` while nothing plays.
    state: Option<Value>,
    shown: bool,
    expanded: bool,
    /// Whether the pointer loop is running.
    following: bool,
}

static ISLAND: Mutex<Island> =
    Mutex::new(Island { state: None, shown: false, expanded: false, following: false });

fn lock() -> std::sync::MutexGuard<'static, Island> {
    ISLAND.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

/// The window's size for a pill that is open or not.
#[cfg(desktop)]
fn window_size(expanded: bool) -> (f64, f64) {
    if TRANSPARENT {
        FRAME
    } else if expanded {
        EXPANDED
    } else {
        COMPACT
    }
}

#[cfg(desktop)]
fn window(app: &AppHandle) -> Result<WebviewWindow, String> {
    if let Some(window) = app.get_webview_window(LABEL) {
        return Ok(window);
    }
    let (width, height) = window_size(false);
    let builder = WebviewWindowBuilder::new(app, LABEL, WebviewUrl::App("island.html".into()))
        .title("Anime3rb Now Playing")
        .inner_size(width, height)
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
    #[cfg(target_os = "windows")]
    let builder = builder.transparent(true);
    #[cfg(not(target_os = "windows"))]
    let builder = builder.background_color(tauri::window::Color(0, 0, 0, 255));
    let window = builder.build().map_err(|error| error.to_string())?;
    if TRANSPARENT {
        let _ = window.set_ignore_cursor_events(true);
    }
    let _ = window.hide();
    Ok(window)
}

/// Top centre of the screen the app is on.
#[cfg(desktop)]
fn place(app: &AppHandle, window: &WebviewWindow, expanded: bool) {
    let (width, height) = window_size(expanded);
    let _ = window.set_size(LogicalSize::new(width, height));
    let monitor = app
        .get_webview_window("main")
        .and_then(|main| main.current_monitor().ok().flatten())
        .or_else(|| window.primary_monitor().ok().flatten());
    if let Some(monitor) = monitor {
        let scale = monitor.scale_factor();
        let x = monitor.position().x + ((monitor.size().width as f64 - width * scale) / 2.0).round() as i32;
        let gap = if TRANSPARENT { 0.0 } else { TOP };
        let y = monitor.position().y + (gap * scale).round() as i32;
        let _ = window.set_position(PhysicalPosition::new(x, y));
    }
}

/// Whether a point (physical, on screen) is over the pill: centred in the
/// window, TOP below its upper edge, at rest or open. A little slack keeps an open pill from
/// closing at its very edge.
#[cfg(desktop)]
pub(crate) fn over_pill(window: (f64, f64), scale: f64, expanded: bool, point: (f64, f64)) -> bool {
    let (width, height) = if expanded { EXPANDED } else { COMPACT };
    let slack = if expanded { 6.0 } else { 2.0 };
    let half = (width / 2.0 + slack) * scale;
    let centre = window.0 + FRAME.0 * scale / 2.0;
    let top = window.1 + TOP * scale;
    let (x, y) = point;
    (centre - half..=centre + half).contains(&x)
        && (top - slack * scale..=top + (height + slack) * scale).contains(&y)
}

/// While the island is shown, lets the window take the mouse only over the pill.
#[cfg(desktop)]
fn follow_pointer(app: AppHandle) {
    {
        let mut island = lock();
        if island.following || !TRANSPARENT {
            return;
        }
        island.following = true;
    }
    tauri::async_runtime::spawn(async move {
        let mut taking = false;
        loop {
            tokio::time::sleep(FOLLOW_EVERY).await;
            let (shown, expanded) = {
                let island = lock();
                (island.shown, island.expanded)
            };
            let Some(window) = app.get_webview_window(LABEL) else { break };
            if !shown {
                let _ = window.set_ignore_cursor_events(true);
                break;
            }
            let (Ok(pointer), Ok(origin), Ok(scale)) =
                (app.cursor_position(), window.outer_position(), window.scale_factor())
            else {
                continue;
            };
            let over = over_pill((origin.x as f64, origin.y as f64), scale, expanded, (pointer.x, pointer.y));
            if over != taking {
                taking = over;
                let _ = window.set_ignore_cursor_events(!over);
            }
        }
        lock().following = false;
    });
}

/// From the main window: what to show, and whether the island is wanted.
#[cfg(desktop)]
#[tauri::command]
pub async fn music_island_set(app: AppHandle, state: Option<Value>, show: bool) -> Result<(), String> {
    let was_shown = {
        let mut island = lock();
        island.state = state;
        let was = island.shown;
        island.shown = show;
        if show && !was {
            island.expanded = false;
        }
        was
    };
    if show && !was_shown {
        let window = window(&app)?;
        place(&app, &window, false);
        window.show().map_err(|error| error.to_string())?;
        follow_pointer(app.clone());
    } else if !show
        && was_shown
        && let Some(window) = app.get_webview_window(LABEL)
    {
        let _ = window.hide();
    }
    Ok(())
}

#[cfg(mobile)]
#[tauri::command]
pub async fn music_island_set(_app: AppHandle, _state: Option<Value>, _show: bool) -> Result<(), String> {
    Ok(())
}

/// From the island window: what to show now.
#[tauri::command]
pub fn music_island_state() -> Option<Value> {
    lock().state.clone()
}

/// From the island window: a button was used. Opening and closing the pill
/// is handled here; the rest goes to the main window, which plays the music.
#[cfg(desktop)]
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
            // A transparent window keeps its size; the page animates the pill.
            if !TRANSPARENT && shown && let Some(window) = app.get_webview_window(LABEL) {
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

#[cfg(mobile)]
#[tauri::command]
pub async fn music_island_command(_app: AppHandle, _command: Value) -> Result<(), String> {
    Ok(())
}

#[cfg(all(test, desktop))]
mod tests {
    use super::*;

    #[test]
    fn the_pill_takes_the_mouse_only_over_itself() {
        // The window at x=100 on the screen's top edge, at 1× and 2×.
        let origin = (100.0, 0.0);
        let centre = 100.0 + FRAME.0 / 2.0;
        assert!(over_pill(origin, 1.0, false, (centre, 20.0)));
        assert!(!over_pill(origin, 1.0, false, (centre, 2.0)), "above the resting pill");
        assert!(!over_pill(origin, 1.0, false, (centre, 60.0)), "below the resting pill");
        assert!(!over_pill(origin, 1.0, false, (centre + 150.0, 20.0)), "beside the resting pill");
        assert!(over_pill(origin, 1.0, true, (centre + 150.0, 100.0)), "inside the open pill");
        assert!(!over_pill(origin, 1.0, true, (centre, 175.0)), "below the open pill");
        let origin = (200.0, 0.0);
        let centre = 200.0 + FRAME.0;
        assert!(over_pill(origin, 2.0, false, (centre, 16.0 + 60.0)));
        assert!(!over_pill(origin, 2.0, false, (centre, 16.0 + 80.0)));
    }
}
