// The cinematic-light halo lives in its own transparent, click-through window.
// It only ever shows blurred video, so it is positioned around the main window.

use tauri::AppHandle;
#[cfg(desktop)]
use tauri::{Manager, PhysicalPosition, PhysicalSize, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

/// How far the halo sticks out around the main window, in physical pixels.
#[cfg(desktop)]
const MARGIN: i32 = 120;

#[cfg(desktop)]
fn ensure_window(app: &AppHandle) -> Option<WebviewWindow> {
    if let Some(window) = app.get_webview_window("ambient") {
        return Some(window);
    }

    let window = WebviewWindowBuilder::new(
        app,
        "ambient",
        WebviewUrl::App("index.html#ambient".into()),
    )
    .title("Anime3rb ambient")
    .inner_size(240.0, 160.0)
    .decorations(false)
    .transparent(true)
    .shadow(false)
    .skip_taskbar(true)
    .resizable(false)
    .focused(false)
    .visible(false)
    .build()
    .ok()?;

    let _ = window.set_ignore_cursor_events(true);
    make_non_activating(&window);
    Some(window)
}

#[cfg(desktop)]
fn place(app: &AppHandle) {
    let (Some(main), Some(halo)) = (
        app.get_webview_window("main"),
        app.get_webview_window("ambient"),
    ) else {
        return;
    };
    let (Ok(position), Ok(size)) = (main.outer_position(), main.outer_size()) else {
        return;
    };

    let _ = halo.set_position(PhysicalPosition::new(position.x - MARGIN, position.y - MARGIN));
    let _ = halo.set_size(PhysicalSize::new(
        size.width + (MARGIN as u32) * 2,
        size.height + (MARGIN as u32) * 2,
    ));
}

/// Keep the halo glued to the window while it is being moved or resized.
#[cfg(desktop)]
pub fn watch(app: &AppHandle) {
    let Some(main) = app.get_webview_window("main") else {
        return;
    };
    let handle = app.clone();

    main.on_window_event(move |event| {
        if matches!(
            event,
            tauri::WindowEvent::Moved(_) | tauri::WindowEvent::Resized(_)
        ) && handle
            .get_webview_window("ambient")
            .and_then(|halo| halo.is_visible().ok())
            .unwrap_or(false)
        {
            place(&handle);
        }
    });
}

#[tauri::command]
pub fn ambient_show(app: AppHandle) {
    #[cfg(desktop)]
    {
        let Some(halo) = ensure_window(&app) else {
            return;
        };
        place(&app);
        let _ = halo.show();
        send_to_back(&halo);
    }
    #[cfg(not(desktop))]
    {
        let _ = app;
    }
}

#[tauri::command]
pub fn ambient_hide(app: AppHandle) {
    #[cfg(desktop)]
    if let Some(halo) = app.get_webview_window("ambient") {
        let _ = halo.hide();
    }
    #[cfg(not(desktop))]
    let _ = app;
}

#[cfg(windows)]
fn make_non_activating(window: &WebviewWindow) {
    use windows::Win32::Foundation::HWND;
    use windows::Win32::UI::WindowsAndMessaging::{
        GWL_EXSTYLE, GetWindowLongPtrW, SetWindowLongPtrW, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW,
    };

    if let Ok(hwnd) = window.hwnd() {
        // SAFETY: hwnd belongs to a live window owned by this process.
        unsafe {
            let handle = HWND(hwnd.0);
            let style = GetWindowLongPtrW(handle, GWL_EXSTYLE);
            let extra = WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW;
            SetWindowLongPtrW(handle, GWL_EXSTYLE, style | extra.0 as isize);
        }
    }
}

#[cfg(all(desktop, not(windows)))]
fn make_non_activating(_window: &WebviewWindow) {}

/// The halo must sit under the app window, otherwise it would cover the video.
#[cfg(windows)]
fn send_to_back(window: &WebviewWindow) {
    use windows::Win32::Foundation::HWND;
    use windows::Win32::UI::WindowsAndMessaging::{
        HWND_BOTTOM, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, SetWindowPos,
    };

    if let Ok(hwnd) = window.hwnd() {
        // SAFETY: hwnd belongs to a live window owned by this process.
        unsafe {
            let _ = SetWindowPos(
                HWND(hwnd.0),
                Some(HWND_BOTTOM),
                0,
                0,
                0,
                0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
            );
        }
    }
}

#[cfg(all(desktop, not(windows)))]
fn send_to_back(_window: &WebviewWindow) {}
