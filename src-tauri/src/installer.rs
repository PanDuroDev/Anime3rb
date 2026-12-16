use std::{
    env,
    fs,
    path::{Path, PathBuf},
    process::Command,
    thread,
    time::Duration,
};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter};

const APP_NAME: &str = "Kurogane";

// The app's first name. Setup replaces an installation under it.
const OLD_NAME: &str = "Anime3rb";
const OLD_EXE: &str = "anime3rb-app.exe";
const OLD_UNINSTALL_KEY: &str = r"HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall\Anime3rb";
const OLD_DEEP_LINK_KEY: &str = r"HKCU\Software\Classes\anime3rb";

// The bundled binary keeps the crate name (kurogane-app.exe), not the product
// name, so always resolve the payload from the running executable.
fn exe_name() -> String {
    env::current_exe()
        .ok()
        .and_then(|path| path.file_name().map(|name| name.to_string_lossy().into_owned()))
        .unwrap_or_else(|| format!("{APP_NAME}.exe"))
}
const UNINSTALL_KEY: &str = r"HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall\Kurogane";
const DEEP_LINK_KEY: &str = r"HKCU\Software\Classes\kurogane";
const CREATE_NO_WINDOW: u32 = 0x0800_0000;
const DETACHED_PROCESS: u32 = 0x0000_0008;

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InstallerInfo {
    mode: String,
    version: String,
    default_dir: String,
    installed_dir: Option<String>,
    payload_dir: Option<String>,
    silent: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InstallOptions {
    dir: String,
    desktop_shortcut: bool,
    launch: bool,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct Progress {
    stage: String,
    percent: u8,
    label: String,
}

pub fn launch_mode() -> &'static str {
    let args: Vec<String> = env::args().collect();
    if args.iter().any(|arg| arg == "--setup") {
        "setup"
    } else if args.iter().any(|arg| arg == "--uninstall") {
        "uninstall"
    } else {
        "app"
    }
}

fn has_flag(name: &str) -> bool {
    env::args().any(|arg| arg == name)
}

fn arg_value(name: &str) -> Option<String> {
    let args: Vec<String> = env::args().collect();
    args.iter()
        .position(|arg| arg == name)
        .and_then(|index| args.get(index + 1))
        .cloned()
}

fn default_install_dir() -> PathBuf {
    let local = env::var("LOCALAPPDATA")
        .map(PathBuf::from)
        .unwrap_or_else(|_| PathBuf::from(r"C:\Users\Public\AppData\Local"));
    local.join(APP_NAME)
}

/// The folder an installation under the old name moves to.
fn renamed_dir(dir: PathBuf) -> PathBuf {
    let old = dir.file_name().is_some_and(|name| name.to_string_lossy().eq_ignore_ascii_case(OLD_NAME));
    if old { dir.with_file_name(APP_NAME) } else { dir }
}

fn normalize_install_dir(value: &str) -> Result<PathBuf, String> {
    let trimmed = value.trim().trim_matches('"');
    if trimmed.is_empty() {
        return Err("Choose an install folder.".into());
    }
    let path = Path::new(trimmed);
    if !path.is_absolute() {
        return Err("Choose an absolute install folder.".into());
    }
    if path.parent().is_none() {
        return Err("Choose a folder other than the drive root.".into());
    }

    let mut dir = renamed_dir(path.to_path_buf());
    if dir
        .file_name()
        .map(|name| name.to_string_lossy().eq_ignore_ascii_case(APP_NAME))
        != Some(true)
    {
        dir = dir.join(APP_NAME);
    }

    let windows = env::var("WINDIR")
        .unwrap_or_else(|_| r"C:\Windows".into())
        .to_lowercase();
    let lower = dir.to_string_lossy().to_lowercase();
    if lower == windows || lower.starts_with(&format!("{windows}\\")) {
        return Err("Choose a folder outside Windows.".into());
    }
    Ok(dir)
}

fn same_dir(left: &Path, right: &Path) -> bool {
    let normalize = |path: &Path| {
        path.to_string_lossy()
            .trim_end_matches(['\\', '/'])
            .replace('/', "\\")
            .to_lowercase()
    };
    normalize(left) == normalize(right)
}

/// Uninstall only the registered install folder, and never a drive root or
/// a folder too shallow to be an app folder.
fn may_uninstall_from(registered: Option<&Path>, dir: &Path) -> bool {
    let Some(registered) = registered else {
        return false;
    };
    // Counted on the text so the check reads Windows paths the same on any host.
    let depth = dir
        .to_string_lossy()
        .split(['\\', '/'])
        .filter(|part| !part.is_empty())
        .count();
    same_dir(registered, dir) && depth >= 3
}

fn is_same_or_nested(parent: &Path, child: &Path) -> bool {
    let parent = parent.to_string_lossy().to_lowercase();
    let child = child.to_string_lossy().to_lowercase();
    child == parent || child.starts_with(&format!("{parent}\\"))
}

#[cfg_attr(not(windows), allow(unused_variables))]
fn no_window(command: &mut Command) {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(CREATE_NO_WINDOW);
    }
}

fn installed_dir() -> Option<PathBuf> {
    registered_dir(UNINSTALL_KEY, &exe_name()).or_else(|| registered_dir(OLD_UNINSTALL_KEY, OLD_EXE))
}

fn registered_dir(key: &str, exe: &str) -> Option<PathBuf> {
    let mut command = Command::new("reg");
    command.args(["query", key, "/v", "InstallLocation"]);
    no_window(&mut command);
    let output = command.output().ok()?;
    let stdout = String::from_utf8_lossy(&output.stdout);
    let line = stdout.lines().find(|line| line.contains("InstallLocation"))?;
    let value = line.split("REG_SZ").nth(1)?.trim().trim_matches('"');
    let dir = PathBuf::from(value);
    dir.join(exe).is_file().then_some(dir)
}

/// Turns the config window into a frameless setup or uninstall window.
#[cfg(desktop)]
pub fn style_window(app: &tauri::App) {
    use tauri::Manager;

    let Some(window) = app.get_webview_window("main") else {
        return;
    };
    let uninstall = launch_mode() == "uninstall";
    let _ = window.set_decorations(false);
    let _ = window.set_resizable(false);
    let _ = window.set_maximizable(false);
    let _ = window.set_title(if uninstall {
        "Kurogane Uninstall"
    } else {
        "Kurogane Setup"
    });
    let _ = window.set_min_size(Some(tauri::LogicalSize::new(420.0, 380.0)));
    let _ = window.set_size(tauri::LogicalSize::new(
        if uninstall { 560.0 } else { 640.0 },
        if uninstall { 440.0 } else { 560.0 },
    ));
    #[cfg(windows)]
    {
        // The main Windows window disables native shadow for its custom CSS
        // radius. Restore the installer's normal native shadow and square frame.
        let _ = window.set_shadow(true);
        square_corners(&window);
    }
    let _ = window.center();
}

#[cfg(windows)]
fn set_window_corner_preference(window: &tauri::WebviewWindow, preference: u32) {
    use std::ffi::c_void;

    const DWMWA_WINDOW_CORNER_PREFERENCE: u32 = 33;

    #[link(name = "dwmapi")]
    unsafe extern "system" {
        fn DwmSetWindowAttribute(
            hwnd: isize,
            attribute: u32,
            value: *const c_void,
            size: u32,
        ) -> i32;
    }

    let Ok(hwnd) = window.hwnd() else {
        return;
    };
    unsafe {
        DwmSetWindowAttribute(
            hwnd.0 as isize,
            DWMWA_WINDOW_CORNER_PREFERENCE,
            &preference as *const u32 as *const c_void,
            std::mem::size_of::<u32>() as u32,
        );
    }
}

/// Keep the dedicated installer UI square.
#[cfg(windows)]
pub fn square_corners(window: &tauri::WebviewWindow) {
    const DWMWCP_DONOTROUND: u32 = 1;
    set_window_corner_preference(window, DWMWCP_DONOTROUND);
}

#[tauri::command]
pub fn installer_info() -> InstallerInfo {
    let installed = installed_dir();
    InstallerInfo {
        mode: launch_mode().into(),
        version: env!("CARGO_PKG_VERSION").into(),
        default_dir: installed
            .clone()
            .map_or_else(default_install_dir, renamed_dir)
            .to_string_lossy()
            .into_owned(),
        installed_dir: installed.map(|path| path.to_string_lossy().into_owned()),
        payload_dir: arg_value("--payload"),
        silent: has_flag("--silent"),
    }
}

#[tauri::command]
pub fn installer_close(app: AppHandle) {
    app.exit(0);
}

#[tauri::command]
pub async fn installer_install(app: AppHandle, options: InstallOptions) -> Result<(), String> {
    if launch_mode() != "setup" {
        return Err("Setup is only available from the installer.".into());
    }
    tauri::async_runtime::spawn_blocking(move || install(Some(&app), options))
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn installer_uninstall(app: AppHandle, remove_data: bool) -> Result<(), String> {
    if launch_mode() != "uninstall" {
        return Err("Uninstall is only available from the uninstaller.".into());
    }
    tauri::async_runtime::spawn_blocking(move || uninstall(Some(&app), remove_data))
        .await
        .map_err(|error| error.to_string())?
}

/// Runs a silent setup or uninstall before any window or webview exists.
/// Returns the process exit code when the launch is a silent installer run.
pub fn run_silent_mode() -> Option<i32> {
    if !has_flag("--silent") {
        return None;
    }
    let result = match launch_mode() {
        "setup" => {
            let dir = installed_dir().unwrap_or_else(default_install_dir);
            install(
                None,
                InstallOptions {
                    dir: dir.to_string_lossy().into_owned(),
                    desktop_shortcut: true,
                    launch: has_flag("--launch"),
                },
            )
        }
        "uninstall" => uninstall(None, has_flag("--remove-data")),
        _ => return None,
    };
    match result {
        Ok(()) => Some(0),
        Err(error) => {
            let path = env::temp_dir().join("kurogane-installer.log");
            let _ = fs::write(&path, format!("{error}\n"));
            Some(1)
        }
    }
}

fn emit(app: Option<&AppHandle>, stage: &str, percent: u8, label: &str) {
    if let Some(app) = app {
        let _ = app.emit(
            "installer-progress",
            Progress {
                stage: stage.into(),
                percent,
                label: label.into(),
            },
        );
    }
}

fn install(app: Option<&AppHandle>, options: InstallOptions) -> Result<(), String> {
    let dir = normalize_install_dir(&options.dir)?;
    let payload = match arg_value("--payload") {
        Some(value) => PathBuf::from(value),
        None => env::current_exe()
            .ok()
            .and_then(|exe| exe.parent().map(|parent| parent.to_path_buf()))
            .ok_or("Could not find the installer files. Download the release again.")?,
    };
    let source = payload.join(exe_name());
    if !source.is_file() {
        return Err("The installer payload is missing. Download the release again.".into());
    }
    if is_same_or_nested(&payload, &dir) {
        return Err("Choose a folder outside the installer files.".into());
    }

    emit(app, "prepare", 2, "Preparing the installer…");
    stop_running_app(&dir);
    let previous = installed_dir();
    if let Some(previous) = &previous {
        if previous != &dir {
            stop_running_app(previous);
        }
    }
    thread::sleep(Duration::from_millis(350));
    clean_stale_dirs(&dir);

    let staging = PathBuf::from(format!("{}.new-{}", dir.display(), std::process::id()));
    fs::remove_dir_all(&staging).ok();
    fs::create_dir_all(&staging).map_err(|error| format!("Could not prepare the install folder: {error}"))?;

    emit(app, "copy", 6, "Copying application files…");
    copy_dir(&payload, &staging, app)?;
    if !staging.join(exe_name()).is_file() {
        return Err("The installer payload is incomplete.".into());
    }

    emit(app, "swap", 84, "Replacing the previous version…");
    swap_in(&staging, &dir)?;

    emit(app, "shortcuts", 88, "Creating shortcuts…");
    create_shortcuts(&dir, options.desktop_shortcut)?;

    emit(app, "finish", 95, "Registering Kurogane…");
    register_uninstall(&dir)?;
    register_deep_link(&dir)?;

    if let Some(previous) = previous {
        remove_old_name(&previous);
        if previous != dir && !is_same_or_nested(&previous, &dir) {
            fs::remove_dir_all(&previous).ok();
        }
    }

    emit(app, "finish", 100, "Kurogane is ready.");
    if options.launch {
        let _ = Command::new(dir.join(exe_name())).spawn();
    }
    Ok(())
}

fn uninstall(app: Option<&AppHandle>, remove_data: bool) -> Result<(), String> {
    let current = env::current_exe().map_err(|error| error.to_string())?;
    let dir = current
        .parent()
        .ok_or("Could not find the install folder.")?
        .to_path_buf();
    // The uninstaller deletes this whole folder, so it runs only from the
    // folder our setup registered. (The old check also accepted any folder
    // holding the running exe, which is every folder it can run from.)
    if !may_uninstall_from(installed_dir().as_deref(), &dir) {
        return Err("Kurogane is not installed in this folder.".into());
    }

    emit(app, "prepare", 5, "Preparing to uninstall…");
    remove_shortcuts(&dir.join(exe_name()), APP_NAME);
    emit(app, "registry", 45, "Removing app registration…");
    run_reg(&["delete", UNINSTALL_KEY, "/f"]).ok();
    run_reg(&["delete", DEEP_LINK_KEY, "/f"]).ok();
    emit(app, "finish", 80, "Removing application files…");

    let script = uninstall_script(&dir, remove_data);
    let script_path = env::temp_dir().join(format!("kurogane-uninstall-{}.ps1", std::process::id()));
    fs::write(&script_path, script).map_err(|error| format!("Could not prepare cleanup: {error}"))?;
    spawn_detached(
        "powershell.exe",
        &[
            "-NoProfile",
            "-WindowStyle",
            "Hidden",
            "-ExecutionPolicy",
            "Bypass",
            "-File",
            &script_path.to_string_lossy(),
        ],
    )?;

    emit(app, "finish", 100, "Kurogane was removed.");
    Ok(())
}

fn copy_dir(source: &Path, target: &Path, app: Option<&AppHandle>) -> Result<(), String> {
    let files = walk_files(source)?;
    let total = files.iter().map(|(_, size)| *size).sum::<u64>().max(1);
    let mut copied = 0;
    let mut last_percent = 0;
    for (relative, size) in files {
        let destination = target.join(&relative);
        if let Some(parent) = destination.parent() {
            fs::create_dir_all(parent)
                .map_err(|error| format!("Could not create {}: {error}", parent.display()))?;
        }
        fs::copy(source.join(&relative), &destination)
            .map_err(|error| format!("Could not copy {}: {error}", relative.display()))?;
        copied += size;
        let percent = (6 + (copied * 76 / total)) as u8;
        if percent > last_percent {
            last_percent = percent;
            emit(app, "copy", percent, "Copying application files…");
        }
    }
    Ok(())
}

fn walk_files(root: &Path) -> Result<Vec<(PathBuf, u64)>, String> {
    let mut files = Vec::new();
    let mut pending = vec![root.to_path_buf()];
    while let Some(dir) = pending.pop() {
        let entries = fs::read_dir(&dir).map_err(|error| format!("Could not read {}: {error}", dir.display()))?;
        for entry in entries {
            let entry = entry.map_err(|error| error.to_string())?;
            let path = entry.path();
            let metadata = entry.metadata().map_err(|error| error.to_string())?;
            if metadata.is_dir() {
                pending.push(path);
            } else if metadata.is_file() {
                let relative = path
                    .strip_prefix(root)
                    .map_err(|error| error.to_string())?
                    .to_path_buf();
                files.push((relative, metadata.len()));
            }
        }
    }
    Ok(files)
}

fn swap_in(staging: &Path, target: &Path) -> Result<(), String> {
    let backup = PathBuf::from(format!("{}.old-{}", target.display(), std::process::id()));
    fs::remove_dir_all(&backup).ok();
    let had_target = target.exists();
    if had_target {
        rename_with_retry(target, &backup)?;
    }
    match rename_with_retry(staging, target) {
        Ok(()) => {
            fs::remove_dir_all(&backup).ok();
            Ok(())
        }
        Err(error) => {
            if had_target {
                rename_with_retry(&backup, target).ok();
            }
            Err(error)
        }
    }
}

fn rename_with_retry(from: &Path, to: &Path) -> Result<(), String> {
    let mut last = String::new();
    for _ in 0..8 {
        match fs::rename(from, to) {
            Ok(()) => return Ok(()),
            Err(error) => {
                last = error.to_string();
                thread::sleep(Duration::from_millis(250));
            }
        }
    }
    Err(format!("Could not move {}: {last}", from.display()))
}

fn clean_stale_dirs(target: &Path) {
    let Some(parent) = target.parent() else {
        return;
    };
    let Some(base) = target.file_name() else {
        return;
    };
    let base = base.to_string_lossy();
    let Ok(entries) = fs::read_dir(parent) else {
        return;
    };
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().into_owned();
        if name.starts_with(&*base) && (name.contains(".new-") || name.contains(".old-")) {
            fs::remove_dir_all(entry.path()).ok();
        }
    }
}

fn stop_running_app(dir: &Path) {
    let script = format!(
        "$exes = {}, {}; Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object {{ $_.ExecutablePath -in $exes }} | ForEach-Object {{ Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }}",
        ps_quote(&dir.join(exe_name()).to_string_lossy()),
        ps_quote(&dir.join(OLD_EXE).to_string_lossy())
    );
    run_powershell(&script).ok();
}

fn create_shortcuts(dir: &Path, desktop: bool) -> Result<(), String> {
    let exe = dir.join(exe_name());
    let mut script = format!(
        "$ws = New-Object -ComObject WScript.Shell; $exe = {}; $work = {}; $start = Join-Path ([Environment]::GetFolderPath('Programs')) '{APP_NAME}.lnk'; $s = $ws.CreateShortcut($start); $s.TargetPath = $exe; $s.WorkingDirectory = $work; $s.IconLocation = \"$exe,0\"; $s.Description = '{APP_NAME}'; $s.Save()",
        ps_quote(&exe.to_string_lossy()),
        ps_quote(&dir.to_string_lossy())
    );
    if desktop {
        script.push_str(&format!(
            "; $desk = Join-Path ([Environment]::GetFolderPath('Desktop')) '{APP_NAME}.lnk'; $d = $ws.CreateShortcut($desk); $d.TargetPath = $exe; $d.WorkingDirectory = $work; $d.IconLocation = \"$exe,0\"; $d.Description = '{APP_NAME}'; $d.Save()"
        ));
    }
    run_powershell(&script).map(|_| ()).map_err(|error| format!("Could not create shortcuts: {error}"))
}

/// What an installation under the old name registered outside its folder.
fn remove_old_name(previous: &Path) {
    remove_shortcuts(&previous.join(OLD_EXE), OLD_NAME);
    if registered_dir(OLD_UNINSTALL_KEY, OLD_EXE).is_some_and(|dir| same_dir(&dir, previous)) {
        run_reg(&["delete", OLD_UNINSTALL_KEY, "/f"]).ok();
        run_reg(&["delete", OLD_DEEP_LINK_KEY, "/f"]).ok();
    }
}

/// Removes the Start menu and desktop shortcuts called `name` that open `exe`.
fn remove_shortcuts(exe: &Path, name: &str) {
    let script = format!(
        "$exe = {}; $links = @((Join-Path ([Environment]::GetFolderPath('Programs')) '{name}.lnk'), (Join-Path ([Environment]::GetFolderPath('Desktop')) '{name}.lnk')); foreach ($link in $links) {{ try {{ $ws = New-Object -ComObject WScript.Shell; $s = $ws.CreateShortcut($link); if ($s.TargetPath -eq $exe) {{ Remove-Item -LiteralPath $link -Force -ErrorAction SilentlyContinue }} }} catch {{ }} }}",
        ps_quote(&exe.to_string_lossy())
    );
    run_powershell(&script).ok();
}

fn register_uninstall(dir: &Path) -> Result<(), String> {
    let exe = dir.join(exe_name());
    let version = env!("CARGO_PKG_VERSION");
    let values: [(&str, &str, String); 9] = [
        ("DisplayName", "REG_SZ", APP_NAME.into()),
        ("DisplayVersion", "REG_SZ", version.into()),
        ("DisplayIcon", "REG_SZ", format!("{},0", exe.display())),
        ("InstallLocation", "REG_SZ", dir.to_string_lossy().into_owned()),
        ("Publisher", "REG_SZ", "PanDuroDev".into()),
        ("URLInfoAbout", "REG_SZ", "https://github.com/PanDuroDev/Kurogane".into()),
        (
            "UninstallString",
            "REG_SZ",
            format!("\"{}\" --uninstall", exe.display()),
        ),
        (
            "QuietUninstallString",
            "REG_SZ",
            format!("\"{}\" --uninstall --silent", exe.display()),
        ),
        ("NoModify", "REG_DWORD", "1".into()),
    ];
    for (name, kind, value) in values {
        run_reg(&[
            "add",
            UNINSTALL_KEY,
            "/v",
            name,
            "/t",
            kind,
            "/d",
            &value,
            "/f",
        ])?;
    }
    run_reg(&["add", UNINSTALL_KEY, "/v", "NoRepair", "/t", "REG_DWORD", "/d", "1", "/f"])?;
    Ok(())
}

fn register_deep_link(dir: &Path) -> Result<(), String> {
    let exe = dir.join(exe_name());
    let command = format!("\"{}\" \"%1\"", exe.display());
    let icon = format!("{},0", exe.display());
    run_reg(&["add", DEEP_LINK_KEY, "/ve", "/d", "URL:Kurogane protocol", "/f"])?;
    run_reg(&["add", DEEP_LINK_KEY, "/v", "URL Protocol", "/t", "REG_SZ", "/f"])?;
    run_reg(&["add", &format!("{DEEP_LINK_KEY}\\DefaultIcon"), "/ve", "/d", &icon, "/f"])?;
    run_reg(&["add", &format!("{DEEP_LINK_KEY}\\shell\\open\\command"), "/ve", "/d", &command, "/f"])?;
    Ok(())
}

fn uninstall_script(dir: &Path, remove_data: bool) -> String {
    let mut lines = vec![
        "Start-Sleep -Milliseconds 700".to_string(),
        format!("$target = {}", ps_quote(&dir.to_string_lossy())),
        format!("$exe = Join-Path $target '{}'", exe_name()),
        "Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object { $_.ExecutablePath -eq $exe } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }".to_string(),
        "for ($i = 0; $i -lt 60; $i++) {".to_string(),
        "  try { Remove-Item -LiteralPath $target -Recurse -Force -ErrorAction Stop } catch { }".to_string(),
        "  if (-not (Test-Path -LiteralPath $target)) { break }".to_string(),
        "  Start-Sleep -Milliseconds 500".to_string(),
        "}".to_string(),
    ];
    if remove_data {
        for key in ["APPDATA", "LOCALAPPDATA"] {
            if let Ok(base) = env::var(key) {
                for identifier in [crate::old_data::IDENTIFIER, crate::old_data::OLD_IDENTIFIER] {
                    let path = PathBuf::from(&base).join(identifier);
                    lines.push(format!(
                        "Remove-Item -LiteralPath {} -Recurse -Force -ErrorAction SilentlyContinue",
                        ps_quote(&path.to_string_lossy())
                    ));
                }
            }
        }
    }
    lines.push("Remove-Item -LiteralPath $PSCommandPath -Force -ErrorAction SilentlyContinue".to_string());
    lines.join("\n")
}

fn ps_quote(value: &str) -> String {
    format!("'{}'", value.replace('\'', "''"))
}

fn run_powershell(script: &str) -> Result<(), String> {
    let mut command = Command::new("powershell.exe");
    command.args(["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", script]);
    no_window(&mut command);
    let output = command.output().map_err(|error| error.to_string())?;
    if output.status.success() {
        Ok(())
    } else {
        Err(String::from_utf8_lossy(&output.stderr).trim().to_string())
    }
}

fn run_reg(args: &[&str]) -> Result<(), String> {
    let mut command = Command::new("reg");
    command.args(args);
    no_window(&mut command);
    let output = command.output().map_err(|error| error.to_string())?;
    if output.status.success() {
        Ok(())
    } else {
        Err(String::from_utf8_lossy(&output.stderr).trim().to_string())
    }
}

fn spawn_detached(program: &str, args: &[&str]) -> Result<(), String> {
    let mut command = Command::new(program);
    command.args(args);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(CREATE_NO_WINDOW | DETACHED_PROCESS);
    }
    command
        .spawn()
        .map(|_| ())
        .map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    // The setup window only runs on Windows; these are Windows paths.
    #[test]
    #[cfg_attr(not(windows), ignore = "Windows install paths")]
    fn normalizes_install_folder_names() {
        let dir = normalize_install_dir(r"C:\Users\test\Programs").unwrap();
        assert_eq!(dir.file_name().unwrap(), APP_NAME);
        let named = normalize_install_dir(r"C:\Users\test\Programs\Kurogane").unwrap();
        assert_eq!(named, Path::new(r"C:\Users\test\Programs\Kurogane"));
        // An installation under the old name moves beside itself, not inside.
        let old = normalize_install_dir(r"C:\Users\test\Programs\Anime3rb").unwrap();
        assert_eq!(old, named);
    }

    #[test]
    fn rejects_relative_and_drive_root_paths() {
        assert!(normalize_install_dir("Programs").is_err());
        assert!(normalize_install_dir(r"C:\").is_err());
        assert!(normalize_install_dir("").is_err());
    }

    #[test]
    fn uninstall_runs_only_from_the_registered_folder() {
        let registered = Path::new(r"C:\Users\test\AppData\Local\Programs\Anime3rb");
        assert!(may_uninstall_from(
            Some(registered),
            Path::new(r"c:\users\test\appdata\local\programs\anime3rb\")
        ));
        // Any other folder holding a copy of the exe is refused.
        assert!(!may_uninstall_from(Some(registered), Path::new(r"C:\Users\test\Downloads")));
        assert!(!may_uninstall_from(None, Path::new(r"C:\Users\test\Downloads")));
        // Even a registry value pointing at a drive root is refused.
        assert!(!may_uninstall_from(Some(Path::new(r"C:\")), Path::new(r"C:\")));
    }

    #[test]
    fn nested_paths_are_detected_case_insensitively() {
        assert!(is_same_or_nested(
            Path::new(r"C:\Apps\Anime3rb"),
            Path::new(r"c:\apps\anime3rb")
        ));
        assert!(is_same_or_nested(
            Path::new(r"C:\Apps\Anime3rb"),
            Path::new(r"C:\Apps\Anime3rb\data")
        ));
        assert!(!is_same_or_nested(
            Path::new(r"C:\Apps\Anime3rb"),
            Path::new(r"C:\Apps\Anime3rb-old")
        ));
    }
}
