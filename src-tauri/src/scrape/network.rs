use serde_json::Value;
use super::ProviderError;
use std::sync::OnceLock;
use std::time::{Duration, Instant};
use tokio::sync::Mutex as AsyncMutex;

const UA: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";
const BASE: &str = "https://anime3rb.com";
pub(super) const KITSU_API: &str = "https://kitsu.io/api/edge";
const ANIZIP_API: &str = "https://api.ani.zip";
pub(super) const NOGITSU_API: &str = "https://api.nogitsu.com/v1";
const NOGITSU_MIN_REQUEST_INTERVAL: Duration = Duration::from_millis(650);

static SCRAPER_CLIENT: OnceLock<Result<reqwest::Client, String>> = OnceLock::new();
static KITSU_CLIENT: OnceLock<Result<reqwest::Client, String>> = OnceLock::new();
static ANIZIP_CLIENT: OnceLock<Result<reqwest::Client, String>> = OnceLock::new();
static FILLER_CLIENT: OnceLock<Result<reqwest::Client, String>> = OnceLock::new();
static NOGITSU_CLIENT: OnceLock<Result<reqwest::Client, String>> = OnceLock::new();
static NOGITSU_RATE_LOCK: OnceLock<AsyncMutex<Option<Instant>>> = OnceLock::new();

fn cached_client(
    slot: &'static OnceLock<Result<reqwest::Client, String>>,
    name: &'static str,
    build: impl FnOnce() -> Result<reqwest::Client, reqwest::Error>,
) -> Result<&'static reqwest::Client, ProviderError> {
    slot.get_or_init(|| build().map_err(|error| error.to_string()))
        .as_ref()
        .map_err(|reason| ProviderError::ClientInitialization {
            client: name,
            reason: reason.clone(),
        })
}

pub(super) fn scraper_client() -> Result<&'static reqwest::Client, ProviderError> {
    cached_client(&SCRAPER_CLIENT, "Anime3rb", || {
        reqwest::Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .user_agent(UA)
            .connect_timeout(Duration::from_secs(8))
            .timeout(Duration::from_secs(30))
            .build()
    })
}

async fn get_text_with_policy(
    client: &reqwest::Client,
    url: &str,
    timeout: Duration,
    attempts: usize,
) -> Result<String, String> {
    let mut last = String::new();
    for _ in 0..attempts {
        match client
            .get(url)
            .timeout(timeout)
            .header("accept-language", "ar,en;q=0.8")
            .header("referer", BASE)
            .send()
            .await
        {
            Ok(response) if response.status().is_success() => {
                return response.text().await.map_err(|error| error.to_string());
            }
            Ok(response) => last = format!("HTTP {}", response.status()),
            Err(error) => last = error.to_string(),
        }
    }
    Err(last)
}

pub(super) async fn get(url: &str) -> Result<String, String> {
    // One retry is enough for the occasional CDN connection drop.
    get_text_with_policy(
        scraper_client().map_err(|error| error.to_string())?,
        url,
        Duration::from_secs(20),
        2,
    ).await
}

pub(super) async fn image_response(url: &str) -> Result<reqwest::Response, String> {
    scraper_client().map_err(|error| error.to_string())?
        .get(url)
        .timeout(Duration::from_secs(15))
        .header("referer", BASE)
        .send()
        .await
        .map_err(|error| error.to_string())
}

pub(super) async fn livewire_page() -> Result<reqwest::Response, String> {
    scraper_client().map_err(|error| error.to_string())?
        .get(format!("{BASE}/titles/list"))
        .timeout(Duration::from_secs(30))
        .header("accept-language", "ar,en;q=0.8")
        .send()
        .await
        .map_err(|error| error.to_string())
}

pub(super) async fn livewire_catalog_page(page: u32, path: &str) -> Result<reqwest::Response, String> {
    scraper_client().map_err(|error| error.to_string())?
        .get(format!("{BASE}{path}?page={page}"))
        .timeout(Duration::from_secs(30))
        .header("accept-language", "ar,en;q=0.8")
        .header("referer", format!("{BASE}{path}"))
        .send()
        .await
        .map_err(|error| error.to_string())
}

pub(super) async fn livewire_update(
    endpoint: &str,
    csrf: &str,
    xsrf: &str,
    cookies: &[String],
    payload: &Value,
) -> Result<reqwest::Response, String> {
    scraper_client().map_err(|error| error.to_string())?
        .post(format!("{BASE}/{endpoint}"))
        .header("accept-language", "ar,en;q=0.8")
        .header("x-livewire", "1")
        .header("x-csrf-token", csrf)
        .header("x-xsrf-token", xsrf)
        .header("cookie", cookies.join("; "))
        .header("referer", format!("{BASE}/titles/list"))
        .header("origin", BASE)
        .json(payload)
        .send()
        .await
        .map_err(|error| error.to_string())
}

pub(super) async fn livewire_catalog_update(
    path: &str,
    page: u32,
    endpoint: &str,
    csrf: &str,
    xsrf: &str,
    cookies: &[String],
    payload: &Value,
) -> Result<reqwest::Response, String> {
    scraper_client().map_err(|error| error.to_string())?
        .post(format!("{BASE}/{endpoint}"))
        .header("accept-language", "ar,en;q=0.8")
        .header("x-livewire", "1")
        .header("x-csrf-token", csrf)
        .header("x-xsrf-token", xsrf)
        .header("cookie", cookies.join("; "))
        .header("referer", format!("{BASE}{path}?page={page}"))
        .header("origin", BASE)
        .json(payload)
        .send()
        .await
        .map_err(|error| error.to_string())
}

fn kitsu_client() -> Result<&'static reqwest::Client, ProviderError> {
    cached_client(&KITSU_CLIENT, "Kitsu", || {
        reqwest::Client::builder()
            .user_agent("Anime3rb/0.1.5")
            .build()
    })
}

pub(super) async fn kitsu_json(url: &str) -> Result<Value, String> {
    let mut last_error = String::from("Kitsu API request failed");
    for attempt in 0..3 {
        let response = match kitsu_client()
            .map_err(|error| error.to_string())?
            .get(url)
            .header(reqwest::header::ACCEPT, "application/vnd.api+json")
            .send()
            .await
        {
            Ok(response) => response,
            Err(error) => {
                last_error = error.to_string();
                if attempt < 2 {
                    tokio::time::sleep(Duration::from_millis(300 * (1 << attempt))).await;
                    continue;
                }
                break;
            }
        };

        let status = response.status();
        if status.as_u16() == 429 {
            last_error = "Kitsu rate limit reached (HTTP 429)".to_string();
            if attempt < 2 {
                let retry_after = response
                    .headers()
                    .get(reqwest::header::RETRY_AFTER)
                    .and_then(|value| value.to_str().ok())
                    .and_then(|value| value.parse::<u64>().ok())
                    .unwrap_or(1)
                    .clamp(1, 30);
                tokio::time::sleep(Duration::from_secs(retry_after)).await;
                continue;
            }
            break;
        }

        if status.is_server_error() && attempt < 2 {
            last_error = format!("Kitsu API returned HTTP {status}");
            tokio::time::sleep(Duration::from_millis(300 * (1 << attempt))).await;
            continue;
        }

        let response = response.error_for_status().map_err(|error| error.to_string())?;
        return response
            .json::<Value>()
            .await
            .map_err(|error| format!("Invalid Kitsu API response: {error}"));
    }

    Err(last_error)
}


fn filler_client() -> Result<&'static reqwest::Client, ProviderError> {
    cached_client(&FILLER_CLIENT, "filler metadata", || {
        reqwest::Client::builder()
            .user_agent("Anime3rb/0.1.8 (episode filler metadata)")
            .timeout(Duration::from_secs(5))
            .build()
    })
}

pub(super) async fn filler_json(url: &str) -> Result<Value, String> {
    let response = filler_client()
        .map_err(|error| error.to_string())?
        .get(url)
        .send()
        .await
        .map_err(|error| error.to_string())?
        .error_for_status()
        .map_err(|error| error.to_string())?;
    response
        .json::<Value>()
        .await
        .map_err(|error| format!("Invalid filler metadata response: {error}"))
}


pub(super) async fn anizip_json(anilist_id: &str) -> Result<Option<Value>, String> {
    let endpoint = format!("{ANIZIP_API}/mappings?anilist_id={anilist_id}");
    let response = cached_client(&ANIZIP_CLIENT, "AniZip", || {
        reqwest::Client::builder()
            .user_agent("Anime3rb/0.1.5")
            .build()
    })
        .map_err(|error| error.to_string())?
        .get(&endpoint)
        .send()
        .await
        .map_err(|error| format!("AniZip request failed: {error}"))?;

    if response.status().as_u16() == 404 {
        return Ok(None);
    }
    if response.status().as_u16() == 429 {
        let delay = response
            .headers()
            .get(reqwest::header::RETRY_AFTER)
            .and_then(|value| value.to_str().ok())
            .and_then(|value| value.parse::<u64>().ok())
            .unwrap_or(2)
            .clamp(1, 30);
        tokio::time::sleep(Duration::from_secs(delay)).await;
        return Err("AniZip rate limit reached (HTTP 429)".to_string());
    }

    let response = response.error_for_status().map_err(|error| error.to_string())?;
    response
        .json::<Value>()
        .await
        .map(Some)
        .map_err(|error| format!("Invalid AniZip response: {error}"))
}

async fn wait_for_nogitsu_slot() {
    let limiter = NOGITSU_RATE_LOCK.get_or_init(|| tokio::sync::Mutex::new(None));
    let mut last_request = limiter.lock().await;
    if let Some(previous) = *last_request {
        let elapsed = previous.elapsed();
        if elapsed < NOGITSU_MIN_REQUEST_INTERVAL {
            tokio::time::sleep(NOGITSU_MIN_REQUEST_INTERVAL - elapsed).await;
        }
    }
    *last_request = Some(Instant::now());
}

pub(super) async fn nogitsu_json(url: &str) -> Result<Value, String> {
    let client = cached_client(&NOGITSU_CLIENT, "Nogitsu", || {
        reqwest::Client::builder()
            .user_agent("Anime3rb/0.1.5 (episode artwork)")
            .build()
    }).map_err(|error| error.to_string())?;

    let mut last_error = String::from("Nogitsu API request failed");
    for attempt in 0..3 {
        wait_for_nogitsu_slot().await;
        let response = match client.get(url).send().await {
            Ok(response) => response,
            Err(error) => {
                last_error = error.to_string();
                if attempt < 2 {
                    tokio::time::sleep(Duration::from_millis(400 * (attempt + 1))).await;
                    continue;
                }
                break;
            }
        };

        let status = response.status();
        if status.as_u16() == 429 {
            last_error = "Nogitsu rate limit reached (HTTP 429)".to_string();
            if attempt < 2 {
                let delay = response
                    .headers()
                    .get(reqwest::header::RETRY_AFTER)
                    .and_then(|value| value.to_str().ok())
                    .and_then(|value| value.parse::<u64>().ok())
                    .or_else(|| {
                        response
                            .headers()
                            .get("RateLimit-Reset")
                            .and_then(|value| value.to_str().ok())
                            .and_then(|value| value.parse::<u64>().ok())
                    })
                    .unwrap_or(2)
                    .clamp(1, 60);
                tokio::time::sleep(Duration::from_secs(delay)).await;
                continue;
            }
            break;
        }

        if status.is_server_error() && attempt < 2 {
            last_error = format!("Nogitsu API returned HTTP {status}");
            tokio::time::sleep(Duration::from_millis(400 * (attempt + 1))).await;
            continue;
        }

        let response = response.error_for_status().map_err(|error| error.to_string())?;
        return response
            .json::<Value>()
            .await
            .map_err(|error| format!("Invalid Nogitsu response: {error}"));
    }
    Err(last_error)
}


#[cfg(test)]
mod tests {
    use super::{get_text_with_policy, scraper_client};
    use std::io::{Read, Write};
    use std::net::TcpListener;
    use std::thread;
    use std::time::Duration;

    fn test_server(responses: Vec<(u64, u16, &'static str)>) -> (String, thread::JoinHandle<()>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap();
        let worker = thread::spawn(move || {
            let mut response_workers = Vec::new();
            for (delay_ms, status, body) in responses {
                let (mut stream, _) = listener.accept().unwrap();
                response_workers.push(thread::spawn(move || {
                    let mut request = [0u8; 1024];
                    let _ = stream.read(&mut request);
                    if delay_ms > 0 {
                        thread::sleep(Duration::from_millis(delay_ms));
                    }
                    let reason = if status == 200 { "OK" } else { "Service Unavailable" };
                    let response = format!(
                        "HTTP/1.1 {status} {reason}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                        body.len()
                    );
                    let _ = stream.write_all(response.as_bytes());
                }));
            }
            for response_worker in response_workers {
                response_worker.join().unwrap();
            }
        });
        (format!("http://{address}/test"), worker)
    }

    #[test]
    fn reuses_one_process_wide_scraper_client() {
        let first = scraper_client().expect("scraper client initializes");
        let second = scraper_client().expect("scraper client is cached");
        assert!(std::ptr::eq(first, second));
    }

    #[tokio::test]
    async fn retries_after_a_request_timeout_and_returns_the_next_response() {
        let (url, worker) = test_server(vec![(100, 200, "late"), (0, 200, "ok")]);
        let client = reqwest::Client::new();
        let body = get_text_with_policy(
            &client,
            &url,
            Duration::from_millis(25),
            2,
        )
        .await
        .unwrap();
        assert_eq!(body, "ok");
        worker.join().unwrap();
    }

    #[tokio::test]
    async fn reports_an_upstream_http_rejection_after_the_retry_budget() {
        let (url, worker) = test_server(vec![(0, 503, "unavailable"), (0, 503, "still unavailable")]);
        let client = reqwest::Client::new();
        let error = get_text_with_policy(
            &client,
            &url,
            Duration::from_secs(1),
            2,
        )
        .await
        .unwrap_err();
        assert!(error.starts_with("HTTP 503"), "unexpected upstream error: {error}");
        worker.join().unwrap();
    }
}
