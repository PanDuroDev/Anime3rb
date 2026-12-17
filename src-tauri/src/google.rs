//! Keeps a profile's history and lists in its person's own Google Drive.
//!
//! The one file is in Drive's hidden app folder: the `drive.appdata` scope
//! shows this app nothing else, and nobody but this app sees the folder. There
//! is no server of our own. What the file says is the page's business
//! (src/lib/google-sync.ts); here it is only text, sent compressed.
//!
//! On computers the person signs in with their own browser, which hands the
//! answer to a port this app opens on 127.0.0.1 for that moment. The refresh
//! token stays in a file beside the app's data and never reaches the page. On
//! Android, Play services gives short-lived tokens instead (GoogleAccess.kt),
//! and the page passes them in.

use std::io::{Read, Write};
use std::sync::OnceLock;
use std::time::Duration;

use flate2::{Compression, read::GzDecoder, write::GzEncoder};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Runtime};

const FILES: &str = "https://www.googleapis.com/drive/v3/files";
const UPLOADS: &str = "https://www.googleapis.com/upload/drive/v3/files";
const ABOUT: &str = "https://www.googleapis.com/drive/v3/about";
const FILE_NAME: &str = "kurogane-sync.json.gz";
/// Far more than a full history; a file larger than this is not ours.
const MAX_BYTES: u64 = 16 * 1024 * 1024;
const BOUNDARY: &str = "kurogane-sync-part";

/// The page knows these by name (src/lib/google-link.ts). Anything else is said as it is.
const RECONNECT: &str = "google:reconnect";
const GONE: &str = "google:gone";

fn client() -> Result<&'static reqwest::Client, String> {
    static CLIENT: OnceLock<reqwest::Client> = OnceLock::new();
    if let Some(client) = CLIENT.get() {
        return Ok(client);
    }
    let client = reqwest::Client::builder()
        .https_only(true)
        .connect_timeout(Duration::from_secs(15))
        .timeout(Duration::from_secs(90))
        .build()
        .map_err(|error| format!("Could not prepare the connection: {error}"))?;
    Ok(CLIENT.get_or_init(|| client))
}

async fn answer(request: reqwest::RequestBuilder) -> Result<reqwest::Response, String> {
    let response = request.send().await.map_err(|_| {
        "Google could not be reached. Check the connection and try again.".to_owned()
    })?;
    let status = response.status().as_u16();
    match status {
        200..=299 => Ok(response),
        401 => Err(RECONNECT.to_owned()),
        403 => {
            let body = response.text().await.unwrap_or_default();
            Err(refusal(&body))
        }
        404 => Err(GONE.to_owned()),
        _ => Err(format!(
            "Google answered with an error ({status}). Try again later."
        )),
    }
}

fn refusal(body: &str) -> String {
    if body.contains("storageQuotaExceeded") {
        "Your Google storage is full.".to_owned()
    } else if body.contains("insufficientPermissions")
        || body.contains("ACCESS_TOKEN_SCOPE_INSUFFICIENT")
    {
        RECONNECT.to_owned()
    } else if body.contains("accessNotConfigured") || body.contains("SERVICE_DISABLED") {
        "Google Drive is not turned on for this app.".to_owned()
    } else {
        "Google refused the request. Try again later.".to_owned()
    }
}

fn pack(contents: &str) -> Result<Vec<u8>, String> {
    let mut encoder = GzEncoder::new(Vec::new(), Compression::default());
    encoder
        .write_all(contents.as_bytes())
        .and_then(|()| encoder.finish())
        .map_err(|error| format!("Could not prepare the data: {error}"))
}

fn unpack(bytes: &[u8]) -> Result<String, String> {
    let damaged = || "The copy in Google Drive is damaged.".to_owned();
    let mut text = Vec::new();
    GzDecoder::new(bytes)
        .take(MAX_BYTES + 1)
        .read_to_end(&mut text)
        .map_err(|_| damaged())?;
    if text.len() as u64 > MAX_BYTES {
        return Err(damaged());
    }
    String::from_utf8(text).map_err(|_| damaged())
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct DriveFile {
    id: String,
    #[serde(default)]
    md5_checksum: String,
}

#[derive(Deserialize)]
struct DriveFiles {
    #[serde(default)]
    files: Vec<DriveFile>,
}

/// Two devices that connect at the same moment can each make a file. The
/// oldest is the one everybody uses.
async fn files(token: &str) -> Result<Vec<DriveFile>, String> {
    let query = format!("name = '{FILE_NAME}' and trashed = false");
    let response = answer(client()?.get(FILES).bearer_auth(token).query(&[
        ("spaces", "appDataFolder"),
        ("q", query.as_str()),
        ("orderBy", "createdTime"),
        ("fields", "files(id,md5Checksum)"),
        ("pageSize", "20"),
    ]))
    .await?;
    let found: DriveFiles = response
        .json()
        .await
        .map_err(|_| "Google's answer could not be read.".to_owned())?;
    Ok(found.files)
}

#[derive(Serialize, Default)]
pub struct DriveCopy {
    file: Option<String>,
    /// Changes whenever the file does.
    revision: Option<String>,
    /// Missing when there is no file yet, or when it is still the `known` revision.
    contents: Option<String>,
}

#[derive(Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Person {
    display_name: String,
    email_address: String,
}

/// Whose account it is. The sync works without knowing.
async fn person(token: &str) -> Person {
    #[derive(Deserialize)]
    struct About {
        user: Person,
    }
    let Ok(client) = client() else {
        return Person::default();
    };
    let Ok(response) = answer(
        client
            .get(ABOUT)
            .bearer_auth(token)
            .query(&[("fields", "user(displayName,emailAddress)")]),
    )
    .await
    else {
        return Person::default();
    };
    response
        .json::<About>()
        .await
        .map(|about| about.user)
        .unwrap_or_default()
}

/// The token the page got from Android, or a new one for this profile's sign-in.
async fn access<R: Runtime>(
    app: &AppHandle<R>,
    profile: &str,
    token: Option<String>,
) -> Result<String, String> {
    if let Some(token) = token.filter(|token| !token.is_empty()) {
        return Ok(token);
    }
    #[cfg(desktop)]
    {
        desktop::access(app, profile).await
    }
    #[cfg(not(desktop))]
    {
        let _ = (app, profile);
        Err(RECONNECT.to_owned())
    }
}

/// Whether this build can sign in by itself. On Android the page asks the phone instead.
#[tauri::command]
pub fn google_available() -> bool {
    #[cfg(desktop)]
    {
        desktop::client_secret().is_some()
    }
    #[cfg(not(desktop))]
    {
        false
    }
}

/// Opens the person's browser and waits for them to agree there.
#[tauri::command]
pub async fn google_connect<R: Runtime>(
    app: AppHandle<R>,
    profile: String,
    verifier: String,
    challenge: String,
    state: String,
) -> Result<Person, String> {
    #[cfg(desktop)]
    {
        let token = desktop::connect(&app, &profile, &verifier, &challenge, &state).await?;
        Ok(person(&token).await)
    }
    #[cfg(not(desktop))]
    {
        let _ = (app, profile, verifier, challenge, state);
        Err("Sign in with the phone's Google account instead.".to_owned())
    }
}

#[tauri::command]
pub fn google_connect_cancel() {
    #[cfg(desktop)]
    desktop::cancel();
}

#[tauri::command]
pub async fn google_person(token: String) -> Person {
    person(&token).await
}

/// Forgets the sign-in on this device. What is in Drive stays.
#[tauri::command]
pub fn google_forget<R: Runtime>(app: AppHandle<R>, profile: String) -> Result<(), String> {
    #[cfg(desktop)]
    {
        desktop::forget(&app, &profile)
    }
    #[cfg(not(desktop))]
    {
        let _ = (app, profile);
        Ok(())
    }
}

#[tauri::command]
pub async fn google_sync_read<R: Runtime>(
    app: AppHandle<R>,
    profile: String,
    token: Option<String>,
    known: Option<String>,
) -> Result<DriveCopy, String> {
    let token = access(&app, &profile, token).await?;
    let Some(file) = files(&token).await?.into_iter().next() else {
        return Ok(DriveCopy::default());
    };
    if !file.md5_checksum.is_empty() && known.as_deref() == Some(file.md5_checksum.as_str()) {
        return Ok(DriveCopy {
            file: Some(file.id),
            revision: known,
            contents: None,
        });
    }
    let mut response = answer(
        client()?
            .get(format!("{FILES}/{}", urlencoding::encode(&file.id)))
            .bearer_auth(&token)
            .query(&[("alt", "media")]),
    )
    .await?;
    let mut bytes = Vec::new();
    while let Some(part) = response
        .chunk()
        .await
        .map_err(|_| "The connection was lost. Try again.".to_owned())?
    {
        bytes.extend_from_slice(&part);
        if bytes.len() as u64 > MAX_BYTES {
            return Err("The copy in Google Drive is too large.".to_owned());
        }
    }
    Ok(DriveCopy {
        file: Some(file.id),
        revision: Some(file.md5_checksum),
        contents: Some(unpack(&bytes)?),
    })
}

/// Replaces the file, or makes it. Answers its new revision.
#[tauri::command]
pub async fn google_sync_write<R: Runtime>(
    app: AppHandle<R>,
    profile: String,
    token: Option<String>,
    file: Option<String>,
    contents: String,
) -> Result<String, String> {
    let token = access(&app, &profile, token).await?;
    let bytes = pack(&contents)?;
    if let Some(file) = file {
        // Deleted from another device since it was read: the next sync sees that.
        let replaced = answer(
            client()?
                .patch(format!("{UPLOADS}/{}", urlencoding::encode(&file)))
                .bearer_auth(&token)
                .query(&[("uploadType", "media"), ("fields", "id,md5Checksum")])
                .header("content-type", "application/gzip")
                .body(bytes),
        )
        .await?;
        return revision(replaced).await;
    }
    let made = answer(
        client()?
            .post(UPLOADS)
            .bearer_auth(&token)
            .query(&[("uploadType", "multipart"), ("fields", "id,md5Checksum")])
            .header(
                "content-type",
                format!("multipart/related; boundary={BOUNDARY}"),
            )
            .body(new_file(&bytes)),
    )
    .await?;
    revision(made).await
}

async fn revision(response: reqwest::Response) -> Result<String, String> {
    let file: DriveFile = response
        .json()
        .await
        .map_err(|_| "Google's answer could not be read.".to_owned())?;
    Ok(file.md5_checksum)
}

/// The file's name and place, then the file, as Drive takes them in one request.
fn new_file(bytes: &[u8]) -> Vec<u8> {
    let about = serde_json::json!({ "name": FILE_NAME, "parents": ["appDataFolder"] });
    let mut body = format!(
        "--{BOUNDARY}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n{about}\r\n--{BOUNDARY}\r\nContent-Type: application/gzip\r\n\r\n"
    )
    .into_bytes();
    body.extend_from_slice(bytes);
    body.extend_from_slice(format!("\r\n--{BOUNDARY}--\r\n").as_bytes());
    body
}

/// Deletes what is in Drive, for good. Nothing on this device changes.
#[tauri::command]
pub async fn google_sync_delete<R: Runtime>(
    app: AppHandle<R>,
    profile: String,
    token: Option<String>,
) -> Result<(), String> {
    let token = access(&app, &profile, token).await?;
    for file in files(&token).await? {
        let deleted = answer(
            client()?
                .delete(format!("{FILES}/{}", urlencoding::encode(&file.id)))
                .bearer_auth(&token),
        )
        .await;
        match deleted {
            Err(error) if error != GONE => return Err(error),
            _ => {}
        }
    }
    Ok(())
}

#[cfg(desktop)]
mod desktop {
    use std::io::{ErrorKind, Read, Write};
    use std::net::{TcpListener, TcpStream};
    use std::path::PathBuf;
    use std::sync::atomic::{AtomicU64, Ordering};
    use std::time::{Duration, Instant};

    use serde::{Deserialize, Serialize};
    use tauri::{AppHandle, Manager, Runtime};

    use super::RECONNECT;

    const CLIENT_ID: &str =
        "505968575833-qcrtcnlbo0leup1ch54pot5q8r97r11r.apps.googleusercontent.com";
    const SCOPE: &str = "https://www.googleapis.com/auth/drive.appdata";
    const SIGN_IN: &str = "https://accounts.google.com/o/oauth2/v2/auth";
    const TOKENS: &str = "https://oauth2.googleapis.com/token";
    const CANCELLED: &str = "google:cancelled";
    const PATIENCE: Duration = Duration::from_secs(5 * 60);

    /// Which sign-in is the current one. A newer one, or a cancel, ends the older.
    static TURN: AtomicU64 = AtomicU64::new(0);

    /// Google asks desktop apps for their "secret" too, and says itself that
    /// they can't keep one. It comes from the build, not from the repository.
    pub fn client_secret() -> Option<String> {
        std::env::var("GOOGLE_CLIENT_SECRET")
            .ok()
            .or_else(|| option_env!("GOOGLE_CLIENT_SECRET").map(str::to_owned))
            .map(|secret| secret.trim().to_owned())
            .filter(|secret| !secret.is_empty() && secret.len() <= 200)
    }

    pub fn cancel() {
        TURN.fetch_add(1, Ordering::SeqCst);
    }

    #[derive(Deserialize, Default)]
    #[serde(default)]
    struct TokenAnswer {
        access_token: String,
        refresh_token: String,
        scope: String,
        error: String,
    }

    #[derive(Serialize, Deserialize)]
    struct SignIn {
        refresh_token: String,
    }

    pub fn is_profile(profile: &str) -> bool {
        (1..=64).contains(&profile.len())
            && profile
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-')
    }

    fn place<R: Runtime>(app: &AppHandle<R>, profile: &str) -> Result<PathBuf, String> {
        if !is_profile(profile) {
            return Err("That is not a profile.".to_owned());
        }
        let folder = app
            .path()
            .app_local_data_dir()
            .map_err(|error| format!("The app's folder is missing: {error}"))?;
        Ok(folder.join("google").join(format!("{profile}.json")))
    }

    fn keep<R: Runtime>(
        app: &AppHandle<R>,
        profile: &str,
        refresh_token: String,
    ) -> Result<(), String> {
        let place = place(app, profile)?;
        let unsaved = |error: std::io::Error| format!("Could not save the sign-in: {error}");
        let text =
            serde_json::to_vec(&SignIn { refresh_token }).map_err(|error| error.to_string())?;
        if let Some(folder) = place.parent() {
            std::fs::create_dir_all(folder).map_err(unsaved)?;
        }
        let mut options = std::fs::OpenOptions::new();
        options.write(true).create(true).truncate(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600);
        }
        options
            .open(place)
            .and_then(|mut file| file.write_all(&text))
            .map_err(unsaved)
    }

    pub fn forget<R: Runtime>(app: &AppHandle<R>, profile: &str) -> Result<(), String> {
        match std::fs::remove_file(place(app, profile)?) {
            Err(error) if error.kind() != ErrorKind::NotFound => {
                Err(format!("Could not forget the sign-in: {error}"))
            }
            _ => Ok(()),
        }
    }

    async fn tokens(form: &[(&str, &str)]) -> Result<TokenAnswer, String> {
        super::client()?
            .post(TOKENS)
            .form(form)
            .send()
            .await
            .map_err(|_| {
                "Google could not be reached. Check the connection and try again.".to_owned()
            })?
            .json()
            .await
            .map_err(|_| "Google's answer could not be read.".to_owned())
    }

    pub async fn access<R: Runtime>(app: &AppHandle<R>, profile: &str) -> Result<String, String> {
        let secret = client_secret().ok_or("This build cannot connect to Google.")?;
        let kept = std::fs::read(place(app, profile)?).map_err(|_| RECONNECT.to_owned())?;
        let SignIn { refresh_token } =
            serde_json::from_slice(&kept).map_err(|_| RECONNECT.to_owned())?;
        let answer = tokens(&[
            ("client_id", CLIENT_ID),
            ("client_secret", &secret),
            ("refresh_token", &refresh_token),
            ("grant_type", "refresh_token"),
        ])
        .await?;
        if answer.error == "invalid_grant" {
            return Err(RECONNECT.to_owned());
        }
        if answer.access_token.is_empty() {
            return Err("Google did not accept the sign-in. Try again later.".to_owned());
        }
        Ok(answer.access_token)
    }

    /// Signs in and keeps it for this profile. Answers a token to use now.
    pub async fn connect<R: Runtime>(
        app: &AppHandle<R>,
        profile: &str,
        verifier: &str,
        challenge: &str,
        state: &str,
    ) -> Result<String, String> {
        let secret = client_secret().ok_or("This build cannot connect to Google.")?;
        place(app, profile)?;
        if !(43..=128).contains(&verifier.len()) || challenge.is_empty() || state.len() < 16 {
            return Err("The sign-in could not be prepared.".to_owned());
        }
        let turn = TURN.fetch_add(1, Ordering::SeqCst) + 1;
        let closed = |error: std::io::Error| format!("The sign-in could not be prepared: {error}");
        let listener = TcpListener::bind(("127.0.0.1", 0)).map_err(closed)?;
        let redirect = format!(
            "http://127.0.0.1:{}",
            listener.local_addr().map_err(closed)?.port()
        );
        let address = reqwest::Url::parse_with_params(
            SIGN_IN,
            &[
                ("client_id", CLIENT_ID),
                ("redirect_uri", &redirect),
                ("response_type", "code"),
                ("scope", SCOPE),
                ("code_challenge", challenge),
                ("code_challenge_method", "S256"),
                ("state", state),
                ("access_type", "offline"),
                ("prompt", "select_account"),
            ],
        )
        .map_err(|error| error.to_string())?;
        tauri_plugin_opener::open_url(address.as_str(), None::<&str>)
            .map_err(|error| format!("Could not open your browser: {error}"))?;

        let expected = state.to_owned();
        let (code, mut browser) =
            tauri::async_runtime::spawn_blocking(move || wait(&listener, &expected, turn))
                .await
                .map_err(|error| error.to_string())??;
        // The browser waits for how it really ended: Google can still refuse.
        let ended = finish(
            app,
            profile,
            turn,
            &[
                ("client_id", CLIENT_ID),
                ("client_secret", &secret),
                ("code", &code),
                ("code_verifier", verifier),
                ("redirect_uri", &redirect),
                ("grant_type", "authorization_code"),
            ],
        )
        .await;
        reply(
            &mut browser,
            if ended.is_ok() {
                &CONNECTED
            } else {
                &NOT_CONNECTED
            },
        );
        if let Some(window) = app.get_webview_window("main") {
            let _ = window.unminimize();
            let _ = window.set_focus();
        }
        ended
    }

    /// Trades the browser's code for the sign-in and keeps it.
    async fn finish<R: Runtime>(
        app: &AppHandle<R>,
        profile: &str,
        turn: u64,
        form: &[(&str, &str)],
    ) -> Result<String, String> {
        let answer = tokens(form).await?;
        if TURN.load(Ordering::SeqCst) != turn {
            return Err(CANCELLED.to_owned());
        }
        if answer.access_token.is_empty() || answer.refresh_token.is_empty() {
            return Err("Google did not accept the sign-in. Try again.".to_owned());
        }
        // The person can untick it on Google's page.
        if !answer.scope.split_whitespace().any(|scope| scope == SCOPE) {
            return Err("Kurogane was not allowed to keep its data in your Google Drive. Connect again and allow it.".to_owned());
        }
        keep(app, profile, answer.refresh_token)?;
        Ok(answer.access_token)
    }

    /// What the browser shows when Google sends the person back.
    pub struct Page {
        status: &'static str,
        kind: &'static str,
        title: &'static str,
        text: &'static str,
    }
    const CONNECTED: Page = Page {
        status: "200 OK",
        kind: "good",
        title: "Google is connected",
        text: "You can close this page and go back to Kurogane.",
    };
    pub const NOT_CONNECTED: Page = Page {
        status: "200 OK",
        kind: "bad",
        title: "Google is not connected",
        text: "Nothing was changed. Close this page and try again in Kurogane.",
    };
    const NOTHING: Page = Page {
        status: "404 Not Found",
        kind: "bad",
        title: "Nothing here",
        text: "You can close this page.",
    };

    pub fn page_text(page: &Page) -> String {
        include_str!("google-page.html")
            .replace("{kind}", page.kind)
            .replace("{title}", page.title)
            .replace("{text}", page.text)
    }

    #[derive(Debug, PartialEq)]
    pub enum Visit {
        Code(String),
        Refused,
        /// The browser's own requests, or a page guessing the port.
        Other,
    }

    /// What a request says, by its first line: `GET /?state=…&code=… HTTP/1.1`.
    pub fn visit(request: &str, state: &str) -> Visit {
        let mut words = request.lines().next().unwrap_or_default().split(' ');
        let (Some("GET"), Some(path)) = (words.next(), words.next()) else {
            return Visit::Other;
        };
        let Ok(address) = reqwest::Url::parse(&format!("http://127.0.0.1{path}")) else {
            return Visit::Other;
        };
        let value = |name: &str| {
            address
                .query_pairs()
                .find(|(key, _)| key == name)
                .map(|(_, value)| value.into_owned())
        };
        if address.path() != "/" || value("state").as_deref() != Some(state) {
            return Visit::Other;
        }
        match value("code") {
            Some(code) if !code.is_empty() => Visit::Code(code),
            _ => Visit::Refused,
        }
    }

    fn request(stream: &mut TcpStream) -> Option<String> {
        stream.set_nonblocking(false).ok()?;
        stream.set_read_timeout(Some(Duration::from_secs(2))).ok()?;
        let mut bytes = Vec::new();
        let mut part = [0_u8; 2048];
        while bytes.len() < 16 * 1024 && !bytes.windows(2).any(|pair| pair == b"\r\n") {
            match stream.read(&mut part) {
                Ok(0) | Err(_) => break,
                Ok(length) => bytes.extend_from_slice(&part[..length]),
            }
        }
        String::from_utf8(bytes).ok()
    }

    fn reply(stream: &mut TcpStream, page: &Page) {
        let text = page_text(page);
        let _ = write!(
            stream,
            "HTTP/1.1 {}\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nContent-Security-Policy: default-src 'none'; style-src 'unsafe-inline'\r\nCache-Control: no-store\r\nReferrer-Policy: no-referrer\r\nConnection: close\r\n\r\n{text}",
            page.status,
            text.len()
        );
        let _ = stream.flush();
    }

    /// Google's code, and the browser that brought it and still waits for a page.
    fn wait(listener: &TcpListener, state: &str, turn: u64) -> Result<(String, TcpStream), String> {
        listener
            .set_nonblocking(true)
            .map_err(|error| error.to_string())?;
        let until = Instant::now() + PATIENCE;
        while Instant::now() < until {
            if TURN.load(Ordering::SeqCst) != turn {
                return Err(CANCELLED.to_owned());
            }
            let Ok((mut stream, _)) = listener.accept() else {
                std::thread::sleep(Duration::from_millis(100));
                continue;
            };
            let Some(request) = request(&mut stream) else {
                continue;
            };
            match visit(&request, state) {
                Visit::Code(code) => return Ok((code, stream)),
                Visit::Refused => {
                    reply(&mut stream, &NOT_CONNECTED);
                    return Err(CANCELLED.to_owned());
                }
                Visit::Other => reply(&mut stream, &NOTHING),
            }
        }
        Err("The sign-in took too long. Try again.".to_owned())
    }
}

#[cfg(test)]
mod tests {
    use super::{BOUNDARY, RECONNECT, new_file, pack, refusal, unpack};

    #[test]
    fn data_survives_the_trip_and_damage_is_noticed() {
        let text = "{\"anime\":\"ون بيس\"}".repeat(500);
        let packed = pack(&text).unwrap();
        assert!(packed.len() * 10 < text.len());
        assert_eq!(unpack(&packed).unwrap(), text);
        assert!(unpack(b"not a gzip file").is_err());
        assert!(unpack(&packed[..packed.len() / 2]).is_err());
    }

    #[test]
    fn a_new_file_goes_in_the_hidden_folder() {
        let body = new_file(b"DATA");
        let text = String::from_utf8(body).unwrap();
        assert!(text.starts_with(&format!("--{BOUNDARY}\r\n")));
        assert!(text.contains("\"parents\":[\"appDataFolder\"]"));
        assert!(text.ends_with(&format!("\r\n\r\nDATA\r\n--{BOUNDARY}--\r\n")));
    }

    #[test]
    fn refusals_say_what_to_do() {
        assert!(refusal("{\"reason\":\"storageQuotaExceeded\"}").contains("full"));
        assert_eq!(
            refusal("{\"reason\":\"insufficientPermissions\"}"),
            RECONNECT
        );
    }

    #[cfg(desktop)]
    #[test]
    fn only_the_awaited_answer_counts() {
        use super::desktop::{Visit, visit};
        assert_eq!(
            visit("GET /?state=abc&code=4%2F0x HTTP/1.1\r\nHost: x", "abc"),
            Visit::Code("4/0x".to_owned())
        );
        assert_eq!(
            visit("GET /?error=access_denied&state=abc HTTP/1.1", "abc"),
            Visit::Refused
        );
        assert_eq!(
            visit("GET /?state=other&code=1 HTTP/1.1", "abc"),
            Visit::Other
        );
        assert_eq!(visit("GET /?code=1 HTTP/1.1", "abc"), Visit::Other);
        assert_eq!(visit("GET /favicon.ico HTTP/1.1", "abc"), Visit::Other);
        assert_eq!(
            visit("POST /?state=abc&code=1 HTTP/1.1", "abc"),
            Visit::Other
        );
        assert_eq!(visit("", "abc"), Visit::Other);
    }

    #[cfg(desktop)]
    #[test]
    fn the_browser_gets_a_whole_page() {
        use super::desktop::{NOT_CONNECTED, page_text};
        let page = page_text(&NOT_CONNECTED);
        assert!(page.contains("<h1>Google is not connected</h1>"));
        assert!(page.contains("<main class=\"bad\">"));
        assert!(
            !["{kind}", "{title}", "{text}"]
                .iter()
                .any(|gap| page.contains(gap))
        );
    }

    #[cfg(desktop)]
    #[test]
    fn a_profile_cannot_name_another_place() {
        use super::desktop::is_profile;
        assert!(is_profile("0b6b5a5e-1111-4222-8333-444455556666"));
        assert!(!is_profile("../other"));
        assert!(!is_profile(""));
    }
}
