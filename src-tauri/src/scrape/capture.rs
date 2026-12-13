use super::parsing::sources::Source;
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{mpsc, Arc};
use std::thread::JoinHandle;
use std::time::{Duration, Instant};
use tauri::{AppHandle, WebviewUrl, WebviewWindowBuilder};

pub(super) type SourceParser = fn(&str) -> Result<Vec<Source>, String>;
pub(super) type PlayerUrlValidator = fn(&str) -> bool;

static WINDOW_ID: AtomicU64 = AtomicU64::new(0);

const SOURCE_HOOK: &str = r#"(function () {
  // Initialization scripts can run in subframes on some WebView implementations.
  // Restrict the capture hook to the approved HTTPS Vid3rb player route.
  var frameHost = (location.hostname || "").toLowerCase();
  var framePath = location.pathname || "";
  var trustedFrameHost = frameHost === "vid3rb.com" || frameHost.endsWith(".vid3rb.com");
  var trustedPlayerPath = ["/player", "/embed"].some(function (prefix) {
    return framePath === prefix || framePath.indexOf(prefix + "/") === 0;
  });
  if (location.protocol !== "https:" ||
      (location.port && location.port !== "443") ||
      !trustedFrameHost || !trustedPlayerPath) return;

  var captured = false;
  var sending = false;
  var activeBody = null;
  var pendingBody = null;
  var queuedBodies = [];
  var rejectedBodies = [];
  var visible = __VISIBLE__;

  function wasRejectedBody(text) {
    return rejectedBodies.indexOf(text) !== -1;
  }

  function markRejectedBody(text) {
    if (wasRejectedBody(text)) return;
    rejectedBodies.push(text);
    if (rejectedBodies.length > 16) rejectedBodies.shift();
  }
  var androidRuntime = /Android/i.test(navigator.userAgent || "");

  function loopbackPermission() {
    if (!navigator.permissions || !navigator.permissions.query) {
      return Promise.resolve("unsupported");
    }
    return navigator.permissions.query({ name: "loopback-network" })
      .then(function (status) { return status.state; })
      // Older WebViews do not know this permission name; there is no LNA gate to wait for.
      .catch(function () { return "unsupported"; });
  }

  function send(text) {
    if (captured || !text || wasRejectedBody(text)) return;

    if (sending) {
      if (text !== activeBody && queuedBodies.indexOf(text) === -1) {
        queuedBodies.push(text);
      }
      return;
    }

    sending = true;
    activeBody = text;
    fetch("http://127.0.0.1:__PORT__/capture", {
      method: "POST",
      mode: "cors",
      cache: "no-store",
      targetAddressSpace: "loopback",
      body: text
    }).then(function (response) {
      if (response.status === 422) {
        // The native parser rejected this candidate. Keep the listener alive and try
        // the next response instead of treating any non-empty POST as a capture.
        sending = false;
        activeBody = null;
        markRejectedBody(text);
        if (pendingBody === text) pendingBody = null;

        var next = null;
        while (queuedBodies.length && !next) {
          var candidate = queuedBodies.shift();
          if (candidate && !wasRejectedBody(candidate)) next = candidate;
        }
        if (next) {
          send(next);
        } else if (!pendingBody) {
          showWaitingForValidResponse();
        }
        return;
      }

      if (!response.ok) {
        throw new Error("The local source-capture listener rejected the request");
      }

      captured = true;
      sending = false;
      activeBody = null;
      pendingBody = null;
      queuedBodies = [];
    }).catch(function () {
      sending = false;
      activeBody = null;
      pendingBody = text;
      if (visible) {
        if (androidRuntime) {
          loopbackPermission().then(function (permission) {
            showStatus(permission);
          });
        } else {
          showStatus("prompt");
        }
      }
    });
  }

  function isSources(url, method) {
    var requestMethod = String(method || "GET").toUpperCase();
    if (requestMethod !== "GET" && requestMethod !== "POST") return false;

    try {
      var candidate = new URL(String(url || ""), location.href);
      var host = (candidate.hostname || "").toLowerCase();
      var trustedHost = host === "vid3rb.com" || host.endsWith(".vid3rb.com");
      var path = (candidate.pathname || "").replace(/\/+$/, "");

      return candidate.protocol === "https:" &&
        (!candidate.port || candidate.port === "443") &&
        !candidate.username &&
        !candidate.password &&
        trustedHost &&
        /(?:^|\/)sources$/i.test(path);
    } catch (_) {
      return false;
    }
  }

  function sendResponse(status, body) {
    if (captured || status < 200 || status >= 300 || !body ||
        wasRejectedBody(body)) return;
    pendingBody = body;

    if (androidRuntime) {
      // Local Network Access wants the first loopback request to come from a user gesture
      // when the permission is still "prompt". The native listener validates the body
      // before it completes capture; rejected candidates leave this WebView listening.
      loopbackPermission().then(function (permission) {
        if (captured) return;
        if (permission === "granted" || permission === "unsupported") {
          send(body);
        } else if (visible) {
          showStatus(permission);
        }
      });
      return;
    }

    // Preserve the existing quiet capture path on desktop WebViews.
    send(body);
  }

  function showStatus(permission) {
    if (!visible || !document.body) return;
    var banner = document.getElementById("a3-checking");
    if (!banner) {
      banner = document.createElement("div");
      banner.id = "a3-checking";
      banner.dir = "rtl";
      banner.setAttribute("role", "status");
      banner.setAttribute("aria-live", "polite");
      banner.style.cssText =
        "position:fixed;top:12px;left:12px;z-index:2147483647;" +
        "display:flex;align-items:center;gap:10px;padding:9px 12px;" +
        "border:1px solid rgba(255,255,255,.18);border-radius:10px;" +
        "background:rgba(15,15,15,.94);color:#fff;" +
        "font:14px Segoe UI,Tahoma,sans-serif;box-shadow:0 4px 18px #0008;" +
        "pointer-events:auto";
      var label = document.createElement("span");
      label.id = "a3-checking-label";
      label.textContent = "Checking the video source…";
      banner.appendChild(label);
      var button = document.createElement("button");
      button.id = "a3-checking-continue";
      button.type = "button";
      button.textContent = "Continue";
      button.disabled = true;
      button.style.cssText =
        "border:0;border-radius:7px;padding:6px 10px;" +
        "background:#2563eb;color:#fff;font:inherit;cursor:pointer";
      button.addEventListener("click", function () {
        if (pendingBody) send(pendingBody);
      });
      banner.appendChild(button);
      document.body.appendChild(banner);
    }

    if (pendingBody) {
      var status = document.getElementById("a3-checking-label");
      var button = document.getElementById("a3-checking-continue");
      if (status) {
        status.textContent = permission === "denied"
          ? "Local access is blocked. Allow local network access in the site settings."
          : "The player responded. Click to allow checking it.";
      }
      if (button) {
        button.disabled = false;
        button.textContent = permission === "denied" ? "Try again" : "Allow and continue";
      }
    }
  }

  function showWaitingForValidResponse() {
    if (!visible) return;
    var status = document.getElementById("a3-checking-label");
    var button = document.getElementById("a3-checking-continue");
    if (status) {
      status.textContent = "That response had no playable source. Waiting for another…";
    }
    if (button) {
      button.disabled = true;
      button.textContent = "Waiting for a source";
    }
  }

  if (visible) {
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", function () {
        showStatus("prompt");
      });
    } else {
      showStatus("prompt");
    }
  }

  var xhrOpen = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (method, url) {
    this.__a3url = url;
    this.__a3method = method;
    return xhrOpen.apply(this, arguments);
  };

  var xhrSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.send = function () {
    var xhr = this;
    if (isSources(xhr.__a3url, xhr.__a3method)) {
      xhr.addEventListener("load", function () {
        sendResponse(xhr.status, xhr.responseText);
      });
    }
    return xhrSend.apply(this, arguments);
  };

  var nativeFetch = window.fetch;
  if (nativeFetch) {
    window.fetch = function (input) {
      var options = arguments[1];
      var url = typeof input === "string"
        ? input
        : input && input.url ? input.url : input;
      var method = options && options.method
        ? options.method
        : input && input.method ? input.method : "GET";
      var request = nativeFetch.apply(this, arguments);
      if (!isSources(url, method)) return request;
      return request.then(function (response) {
        response.clone().text().then(function (body) {
          sendResponse(response.status, body);
        }).catch(function () {});
        return response;
      });
    };
  }

  // The player writes its source array into a script inside player.ready(), so read it from
  // the rendered HTML; that works even when the request never passes through XHR/fetch.
  // Try the largest populated assignment first; the native parser decides whether it is playable.
  var checkInlineSources = function () {
    try {
      var html = document.documentElement.innerHTML;
      var pattern = /\bvideo_sources\s*=\s*\[/g;
      var best = null;
      var match;
      while ((match = pattern.exec(html))) {
        var start = match.index + match[0].length - 1;
        var depth = 0;
        var inString = false;
        var escaped = false;
        for (var i = start; i < html.length; i++) {
          var ch = html.charAt(i);
          if (inString) {
            if (escaped) escaped = false;
            else if (ch === "\\") escaped = true;
            else if (ch === '"') inString = false;
            continue;
          }
          if (ch === '"') inString = true;
          else if (ch === "[") depth++;
          else if (ch === "]") {
            depth--;
            if (depth === 0) {
              try {
                var parsed = JSON.parse(html.slice(start, i + 1));
                if (parsed.length &&
                    parsed.some(function (item) {
                      return item && typeof item.src === "string" && item.src;
                    }) &&
                    (!best || parsed.length > best.length)) {
                  best = parsed;
                }
              } catch (e) {}
              break;
            }
          }
        }
      }
      if (best) sendResponse(200, JSON.stringify(best));
    } catch (e) {}
  };
  checkInlineSources();
  setInterval(checkInlineSources, 400);

  var checkExistingSources = function () {
    try {
      if (typeof video_sources !== "undefined" &&
          Array.isArray(video_sources) &&
          video_sources.length) {
        sendResponse(200, JSON.stringify(video_sources));
      }
    } catch (e) {}
  };
  checkExistingSources();
  // Android can inject initialization scripts after remote-page scripts have run.
  // Keep checking the page's populated global array so a missed XHR/fetch is recoverable.
  setInterval(checkExistingSources, 300);

  // Prevent a player preview from producing audio in either capture window.
  document.addEventListener("play", function (event) {
    if (event.target && typeof event.target.muted === "boolean") {
      event.target.muted = true;
      event.target.pause();
    }
  }, true);
})();"#;

fn read_callback_request(
    stream: &mut TcpStream,
    cancelled: &AtomicBool,
    deadline: Instant,
) -> Option<(String, String, String)> {
    const MAX_BODY: usize = 2 * 1024 * 1024;
    let mut buffer = Vec::new();
    let mut method = String::new();
    let mut path = String::new();
    let mut expected = None;

    loop {
        if cancelled.load(Ordering::Acquire) || Instant::now() >= deadline {
            return None;
        }
        if buffer.len() > MAX_BODY + 16 * 1024 {
            return None;
        }

        let mut chunk = [0u8; 4096];
        let read = match stream.read(&mut chunk) {
            Ok(0) => return None,
            Ok(read) => read,
            Err(error) if error.kind() == std::io::ErrorKind::WouldBlock => {
                std::thread::sleep(Duration::from_millis(5));
                continue;
            }
            Err(error) if error.kind() == std::io::ErrorKind::Interrupted => continue,
            Err(_) => return None,
        };
        buffer.extend_from_slice(&chunk[..read]);

        if expected.is_none() {
            let Some(end) = buffer.windows(4).position(|part| part == b"\r\n\r\n") else {
                continue;
            };
            let headers = String::from_utf8_lossy(&buffer[..end]);
            let mut request_line = headers.lines().next()?.split_whitespace();
            method = request_line.next()?.to_ascii_uppercase();
            path = request_line.next()?.to_string();
            if path.is_empty() {
                return None;
            }
            expected = Some(
                headers
                    .lines()
                    .filter_map(|line| line.split_once(':'))
                    .find(|(name, _)| name.trim().eq_ignore_ascii_case("content-length"))
                    .and_then(|(_, value)| value.trim().parse::<usize>().ok())
                    .unwrap_or(0),
            );
            buffer.drain(..end + 4);
            if expected.is_some_and(|length| length > MAX_BODY) {
                return None;
            }
        }

        if let Some(length) = expected {
            if buffer.len() >= length {
                return Some((
                    method,
                    path,
                    String::from_utf8_lossy(&buffer[..length]).to_string(),
                ));
            }
        }
    }
}

fn callback_response(stream: &mut TcpStream, status: u16) {
    const CORS: &str =
        "Access-Control-Allow-Origin: *\r\nAccess-Control-Allow-Methods: POST, OPTIONS\r\nAccess-Control-Allow-Headers: content-type\r\nCache-Control: no-store\r\n";
    let (reason, body) = match status {
        200 => ("OK", "OK"),
        204 => ("No Content", ""),
        404 => ("Not Found", ""),
        405 => ("Method Not Allowed", ""),
        422 => ("Unprocessable Content", ""),
        _ => ("Internal Server Error", ""),
    };
    let content_type = if body.is_empty() {
        ""
    } else {
        "Content-Type: text/plain; charset=utf-8\r\n"
    };
    let response = format!(
        "HTTP/1.1 {status} {reason}\r\n{CORS}{content_type}Content-Length: {}\r\nConnection: close\r\n\r\n{body}",
        body.len()
    );
    let _ = stream.write_all(response.as_bytes());
}

fn validate_callback_request(
    method: &str,
    path: &str,
    body: &str,
    parse_sources: SourceParser,
) -> Result<Option<Vec<Source>>, u16> {
    if path != "/capture" {
        return Err(404);
    }

    match method {
        "OPTIONS" => Ok(None),
        // The parser remains the single authority for source shape, HTTPS validation,
        // and Premium filtering; this module only owns the loopback transport.
        "POST" => parse_sources(body).map(Some).map_err(|_| 422),
        _ => Err(405),
    }
}

struct LoopbackCapture {
    port: u16,
    receiver: Option<mpsc::Receiver<Vec<Source>>>,
    cancelled: Arc<AtomicBool>,
    worker: Option<JoinHandle<()>>,
}

impl LoopbackCapture {
    fn port(&self) -> u16 {
        self.port
    }

    fn wait_blocking(mut self, timeout: Duration) -> Result<Vec<Source>, String> {
        let receiver = self
            .receiver
            .take()
            .ok_or_else(|| "The player capture listener was already consumed".to_string())?;
        let result = receiver.recv_timeout(timeout);
        drop(self);
        map_capture_result(result)
    }

    async fn wait(mut self, timeout: Duration) -> Result<Vec<Source>, String> {
        let receiver = self
            .receiver
            .take()
            .ok_or_else(|| "The player capture listener was already consumed".to_string())?;
        let result = tokio::task::spawn_blocking(move || receiver.recv_timeout(timeout))
            .await
            .map_err(|error| error.to_string())?;
        drop(self);
        map_capture_result(result)
    }
}

impl Drop for LoopbackCapture {
    fn drop(&mut self) {
        self.cancelled.store(true, Ordering::Release);
        if let Some(worker) = self.worker.take() {
            let _ = worker.join();
        }
    }
}

fn map_capture_result(
    result: Result<Vec<Source>, mpsc::RecvTimeoutError>,
) -> Result<Vec<Source>, String> {
    result.map_err(|error| match error {
        mpsc::RecvTimeoutError::Timeout => {
            "Timed out waiting for a valid player source response".to_string()
        }
        mpsc::RecvTimeoutError::Disconnected => {
            "The player capture listener stopped unexpectedly".to_string()
        }
    })
}

fn callback_server(
    timeout: Duration,
    parse_sources: SourceParser,
) -> Result<LoopbackCapture, String> {
    let listener = TcpListener::bind("127.0.0.1:0").map_err(|error| error.to_string())?;
    listener.set_nonblocking(true).map_err(|error| error.to_string())?;
    let port = listener.local_addr().map_err(|error| error.to_string())?.port();
    let (sender, receiver) = mpsc::channel();
    let cancelled = Arc::new(AtomicBool::new(false));
    let thread_cancelled = Arc::clone(&cancelled);

    let worker = std::thread::spawn(move || {
        let deadline = Instant::now() + timeout + Duration::from_secs(3);
        while !thread_cancelled.load(Ordering::Acquire) && Instant::now() < deadline {
            match listener.accept() {
                Ok((mut stream, _)) => {
                    if stream.set_nonblocking(true).is_err() {
                        continue;
                    }
                    let Some((method, path, body)) =
                        read_callback_request(&mut stream, &thread_cancelled, deadline)
                    else {
                        continue;
                    };
                    let sources = match validate_callback_request(&method, &path, &body, parse_sources) {
                        Ok(Some(sources)) => sources,
                        Ok(None) => {
                            let _ = stream.set_nonblocking(false);
                            let _ = stream.set_write_timeout(Some(Duration::from_secs(1)));
                            callback_response(&mut stream, 204);
                            continue;
                        }
                        Err(status) => {
                            let _ = stream.set_nonblocking(false);
                            let _ = stream.set_write_timeout(Some(Duration::from_secs(1)));
                            callback_response(&mut stream, status);
                            continue;
                        }
                    };

                    let _ = stream.set_nonblocking(false);
                    let _ = stream.set_write_timeout(Some(Duration::from_secs(1)));
                    callback_response(&mut stream, 200);
                    let _ = sender.send(sources);
                    break;
                }
                Err(error) if error.kind() == std::io::ErrorKind::WouldBlock => {
                    std::thread::sleep(Duration::from_millis(10));
                }
                Err(error) if error.kind() == std::io::ErrorKind::Interrupted => continue,
                Err(_) => break,
            }
        }
    });

    Ok(LoopbackCapture {
        port,
        receiver: Some(receiver),
        cancelled,
        worker: Some(worker),
    })
}

struct TemporaryCaptureWindow(tauri::WebviewWindow);

impl Drop for TemporaryCaptureWindow {
    fn drop(&mut self) {
        let _ = self.0.close();
    }
}

async fn browser_sources_once(
    app: &AppHandle,
    player_url: &str,
    visible: bool,
    timeout: Duration,
    validate_player_url: PlayerUrlValidator,
    parse_sources: SourceParser,
) -> Result<Vec<Source>, String> {
    if !validate_player_url(player_url) {
        return Err("Unsupported player page URL".to_string());
    }

    // The listener guard stops and joins its worker on build errors, timeouts,
    // cancelled futures, and normal completion.
    let listener = callback_server(timeout, parse_sources)?;
    let label = format!("sources-{}", WINDOW_ID.fetch_add(1, Ordering::Relaxed));
    let script = SOURCE_HOOK
        .replace("__PORT__", &listener.port().to_string())
        .replace("__VISIBLE__", if visible { "true" } else { "false" });
    let url = reqwest::Url::parse(player_url).map_err(|error| error.to_string())?;

    let window = WebviewWindowBuilder::new(app, label, WebviewUrl::External(url))
        // Keep the capture hook confined to the approved Vid3rb player origin and route.
        .on_navigation(move |url| validate_player_url(url.as_str()))
        .title(if visible {
            "Anime3rb - Checking source"
        } else {
            "Anime3rb - Source capture"
        })
        .inner_size(
            if visible { 720.0 } else { 1280.0 },
            if visible { 480.0 } else { 820.0 },
        )
        .visible(visible)
        .initialization_script(&script)
        .build()
        .map_err(|error| error.to_string())?;
    let window_guard = TemporaryCaptureWindow(window);

    let sources = listener.wait(timeout).await?;
    drop(window_guard);
    Ok(sources)
}

pub(super) async fn browser_sources(
    app: &AppHandle,
    player_url: &str,
    validate_player_url: PlayerUrlValidator,
    parse_sources: SourceParser,
) -> Result<Vec<Source>, String> {
    match browser_sources_once(
        app,
        player_url,
        false,
        Duration::from_secs(12),
        validate_player_url,
        parse_sources,
    )
    .await
    {
        Ok(sources) => Ok(sources),
        Err(hidden_error) => {
            browser_sources_once(
                app,
                player_url,
                true,
                Duration::from_secs(60),
                validate_player_url,
                parse_sources,
            )
            .await
            .map_err(|visible_error| {
                format!(
                    "Hidden capture failed ({hidden_error}); visible verification failed: {visible_error}"
                )
            })
        }
    }
}

#[cfg(test)]
mod source_capture_validation_tests {
    use super::{callback_server, validate_callback_request, Source};
    use std::io::{Read, Write};
    use std::net::TcpStream;
    use std::time::Duration;

    const VALID_SOURCES: &str = r#"[{"label":"720p","res":"720","src":"https://cdn.provider.example/720.m3u8"}]"#;

    fn parse_sources(body: &str) -> Result<Vec<Source>, String> {
        super::super::parsing::sources::parse_video_sources(body)
    }

    fn post_capture(port: u16, path: &str, body: &str) -> String {
        let mut stream = TcpStream::connect(("127.0.0.1", port)).unwrap();
        let request = format!(
            "POST {path} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
            body.as_bytes().len()
        );
        stream.write_all(request.as_bytes()).unwrap();

        let mut response = Vec::new();
        stream.read_to_end(&mut response).unwrap();
        String::from_utf8(response).unwrap()
    }

    #[test]
    fn rejects_non_capture_paths_and_unsupported_methods() {
        assert!(matches!(
            validate_callback_request("POST", "/api/sources", VALID_SOURCES, parse_sources),
            Err(404)
        ));
        assert!(matches!(
            validate_callback_request("GET", "/capture", VALID_SOURCES, parse_sources),
            Err(405)
        ));
        assert!(matches!(
            validate_callback_request("OPTIONS", "/capture", "", parse_sources),
            Ok(None)
        ));
    }

    #[test]
    fn rejects_error_empty_and_unplayable_source_payloads() {
        for body in [
            "not json",
            r#"{"error":"upstream unavailable"}"#,
            "[]",
            r#"[{"label":"720p","res":"720"}]"#,
            r#"[{"src":"http://cdn.provider.example/720.m3u8"}]"#,
        ] {
            assert!(matches!(
                validate_callback_request("POST", "/capture", body, parse_sources),
                Err(422)
            ));
        }
    }

    #[test]
    fn accepts_only_payloads_with_at_least_one_valid_playable_source() {
        let sources = match validate_callback_request("POST", "/capture", VALID_SOURCES, parse_sources) {
            Ok(Some(sources)) => sources,
            _ => panic!("expected a validated source list"),
        };
        assert_eq!(sources.len(), 1);
        assert_eq!(sources[0].label, "720p");
    }

    #[test]
    fn callback_listener_keeps_waiting_after_invalid_and_unrelated_posts() {
        let listener = callback_server(Duration::from_secs(3), parse_sources).unwrap();
        let port = listener.port();

        let invalid = post_capture(port, "/capture", r#"{"error":"not a source list"}"#);
        assert!(invalid.starts_with("HTTP/1.1 422 "), "{invalid}");

        let unrelated = post_capture(port, "/api/sources", VALID_SOURCES);
        assert!(unrelated.starts_with("HTTP/1.1 404 "), "{unrelated}");

        let valid = post_capture(port, "/capture", VALID_SOURCES);
        assert!(valid.starts_with("HTTP/1.1 200 "), "{valid}");

        let sources = listener.wait_blocking(Duration::from_secs(1)).unwrap();
        assert_eq!(sources.len(), 1);
        assert_eq!(sources[0].src, "https://cdn.provider.example/720.m3u8");
    }

    #[test]
    fn times_out_and_joins_the_loopback_listener() {
        let listener = callback_server(Duration::from_millis(50), parse_sources).unwrap();
        let error = listener.wait_blocking(Duration::from_millis(20)).unwrap_err();
        assert!(error.contains("Timed out"));
    }

    #[test]
    fn dropping_during_a_partial_request_cleans_up_the_listener_worker() {
        let listener = callback_server(Duration::from_secs(5), parse_sources).unwrap();
        let mut stream = TcpStream::connect(("127.0.0.1", listener.port())).unwrap();
        stream
            .write_all(
                format!(
                    "POST /capture HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Length: 100\r\n\r\npartial"
                )
                .as_bytes(),
            )
            .unwrap();
        drop(stream);
        drop(listener);
    }
}
