use serde_json::Value;
use super::ProviderError;
use crate::provider_reliability::{request_with_retry, RequestFailure};
use crate::providers::ANIME3RB_PROVIDER_ID;
use std::sync::OnceLock;
use std::time::{Duration, Instant};
use tokio::sync::Mutex as AsyncMutex;

const UA: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";
const BASE: &str = "https://anime3rb.com";

/// Prefix of the error a Cloudflare browser check returns. Callers match on it
/// to tell a check apart from an outage.
pub(super) const CHALLENGE_ERROR: &str = "Cloudflare browser check";

/// A response header as text.
fn header<'a>(response: &'a reqwest::Response, name: &str) -> Option<&'a str> {
    response.headers().get(name)?.to_str().ok()
}

/// Whether the answer is Cloudflare's browser check instead of the page.
pub(crate) fn is_cloudflare_challenge(response: &reqwest::Response) -> bool {
    header(response, "cf-mitigated").is_some_and(|value| value.eq_ignore_ascii_case("challenge"))
}

/// The wait a rate-limited answer asks for, in seconds.
fn retry_after(response: &reqwest::Response) -> Option<u64> {
    header(response, "retry-after")?.parse().ok()
}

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

/// Hosts a scraper redirect may land on. Redirects used to be refused
/// outright, so a renamed title or episode (the site answers 301 to its new
/// URL) failed with "HTTP 301". They are followed only over HTTPS, without
/// credentials, to Anime3rb or its player host, or within the same host.
fn redirect_allowed(from: &reqwest::Url, to: &reqwest::Url) -> bool {
    let trusted = |host: &str| {
        matches!(host, "anime3rb.com" | "www.anime3rb.com" | "vid3rb.com") || host.ends_with(".vid3rb.com")
    };
    to.scheme() == "https"
        && to.username().is_empty()
        && to.password().is_none()
        && to.port_or_known_default() == Some(443)
        && to.host_str().is_some_and(|host| trusted(host) || Some(host) == from.host_str())
}

const MAX_SCRAPER_REDIRECTS: usize = 5;

fn scraper_redirect_policy() -> reqwest::redirect::Policy {
    reqwest::redirect::Policy::custom(|attempt| {
        let allowed = attempt.previous().len() <= MAX_SCRAPER_REDIRECTS
            && attempt
                .previous()
                .last()
                .is_some_and(|from| redirect_allowed(from, attempt.url()));
        if allowed { attempt.follow() } else { attempt.stop() }
    })
}

pub(super) fn scraper_client() -> Result<&'static reqwest::Client, ProviderError> {
    cached_client(&SCRAPER_CLIENT, "Anime3rb", || {
        reqwest::Client::builder()
            .redirect(scraper_redirect_policy())
            .user_agent(UA)
            .connect_timeout(Duration::from_secs(8))
            .timeout(Duration::from_secs(30))
            .build()
    })
}

async fn send_with_policy<F>(
    provider_id: &str,
    attempts: usize,
    mut build_request: F,
) -> Result<reqwest::Response, String>
where
    F: FnMut() -> reqwest::RequestBuilder,
{
    request_with_retry(provider_id, attempts, || {
        let request = build_request();
        async move {
            let response = request
                .send()
                .await
                .map_err(|error| RequestFailure::retryable(error.to_string()))?;
            let status = response.status();
            if status.is_success() {
                return Ok(response);
            }
            // A browser check is not an outage: retrying it only repeats the
            // check and counts against the circuit breaker.
            if is_cloudflare_challenge(&response) {
                return Err(RequestFailure::permanent(format!("{CHALLENGE_ERROR} (HTTP {status})")));
            }
            // A 4xx means the provider answered; only a transient status is
            // retried or allowed to trip the provider circuit.
            let retryable = status == reqwest::StatusCode::REQUEST_TIMEOUT
                || status == reqwest::StatusCode::TOO_MANY_REQUESTS
                || status.is_server_error();
            let message = format!("HTTP {status}");
            Err(if retryable {
                RequestFailure::retryable(message)
            } else {
                RequestFailure::permanent(message)
            })
        }
    })
    .await
}

async fn get_text_with_policy(
    client: &reqwest::Client,
    url: &str,
    timeout: Duration,
    attempts: usize,
    provider_id: &str,
    referer: &str,
) -> Result<String, String> {
    let response = send_with_policy(provider_id, attempts, || {
        client
            .get(url)
            .timeout(timeout)
            .header("accept-language", "ar,en;q=0.8")
            .header("referer", referer)
    })
    .await?;

    response.text().await.map_err(|error| error.to_string())
}
pub(super) async fn get(url: &str) -> Result<String, String> {
    get_with_referer(url, BASE).await
}

/// The player page is embedded by the episode page, so a browser sends that
/// episode as its Referer; sending the same is less likely to be refused.
pub(super) async fn get_with_referer(url: &str, referer: &str) -> Result<String, String> {
    // Retry transient transport and HTTP failures with bounded backoff.
    get_text_with_policy(
        scraper_client().map_err(|error| error.to_string())?,
        url,
        Duration::from_secs(20),
        3,
        ANIME3RB_PROVIDER_ID,
        referer,
    )
    .await
}

/// Poster failures are tracked apart from page scraping: a flaky image CDN
/// used to trip the Anime3rb breaker and block search and episodes for 30 s.
const ANIME3RB_IMAGES_ID: &str = "anime3rb-images";

/// GETs from Anime3rb with the retries its pages use.
async fn scraper_get(
    provider_id: &str,
    url: &str,
    timeout: u64,
    headers: &[(&str, &str)],
) -> Result<reqwest::Response, String> {
    let client = scraper_client().map_err(|error| error.to_string())?;
    send_with_policy(provider_id, 3, || {
        let request = client.get(url).timeout(Duration::from_secs(timeout));
        headers.iter().fold(request, |request, (name, value)| request.header(*name, *value))
    })
    .await
}

pub(super) async fn image_response(url: &str) -> Result<reqwest::Response, String> {
    scraper_get(ANIME3RB_IMAGES_ID, url, 15, &[("referer", BASE)]).await
}

pub(super) async fn livewire_page() -> Result<reqwest::Response, String> {
    let url = format!("{BASE}/titles/list");
    scraper_get(ANIME3RB_PROVIDER_ID, &url, 30, &[("accept-language", "ar,en;q=0.8")]).await
}

pub(super) async fn livewire_catalog_page(page: u32, path: &str) -> Result<reqwest::Response, String> {
    let referer = format!("{BASE}{path}");
    let url = format!("{referer}?page={page}");
    let headers = [("accept-language", "ar,en;q=0.8"), ("referer", referer.as_str())];
    scraper_get(ANIME3RB_PROVIDER_ID, &url, 30, &headers).await
}

/// Posts a change to the page at `page_path`, the way that page does it itself.
pub(super) async fn livewire_update(
    page_path: &str,
    endpoint: &str,
    csrf: &str,
    xsrf: &str,
    cookies: &[String],
    payload: &Value,
) -> Result<reqwest::Response, String> {
    let client = scraper_client().map_err(|error| error.to_string())?;
    let url = format!("{BASE}/{endpoint}");
    let referer = format!("{BASE}{page_path}");
    let cookie = cookies.join("; ");
    send_with_policy(ANIME3RB_PROVIDER_ID, 3, || {
        client
            .post(&url)
            .header("accept-language", "ar,en;q=0.8")
            .header("x-livewire", "1")
            .header("x-csrf-token", csrf)
            .header("x-xsrf-token", xsrf)
            .header("cookie", &cookie)
            .header("referer", &referer)
            .header("origin", BASE)
            .json(payload)
    })
    .await
}

/// A client for the services that add artwork and details to a title.
fn metadata_client(
    slot: &'static OnceLock<Result<reqwest::Client, String>>,
    name: &'static str,
    user_agent: &'static str,
) -> Result<&'static reqwest::Client, String> {
    cached_client(slot, name, || {
        reqwest::Client::builder()
            .user_agent(user_agent)
            // No default timeout in reqwest: a stalled connection hung artwork and
            // metadata loads forever.
            .connect_timeout(Duration::from_secs(8))
            .timeout(Duration::from_secs(20))
            .build()
    })
    .map_err(|error| error.to_string())
}

const METADATA_ATTEMPTS: u32 = 3;

/// Asks one of those services for JSON, again after a dropped connection, a
/// server error (waiting `pause(attempt)`) or a rate limit (waiting as long as
/// `limit_wait` reads from the answer).
async fn metadata_json<R>(
    name: &str,
    request: impl Fn() -> R,
    pause: impl Fn(u32) -> Duration,
    limit_wait: impl Fn(&reqwest::Response) -> u64,
) -> Result<Value, String>
where
    R: Future<Output = reqwest::RequestBuilder>,
{
    let mut attempt = 0;
    loop {
        let last = attempt + 1 == METADATA_ATTEMPTS;
        let (wait, error) = match request().await.send().await {
            Err(error) => (pause(attempt), error.to_string()),
            Ok(response) if response.status().as_u16() == 429 => {
                (Duration::from_secs(limit_wait(&response)), format!("{name} rate limit reached (HTTP 429)"))
            }
            Ok(response) if response.status().is_server_error() && !last => {
                (pause(attempt), format!("{name} API returned HTTP {}", response.status()))
            }
            Ok(response) => {
                return response
                    .error_for_status()
                    .map_err(|error| error.to_string())?
                    .json::<Value>()
                    .await
                    .map_err(|error| format!("Invalid {name} response: {error}"));
            }
        };
        if last {
            return Err(error);
        }
        tokio::time::sleep(wait).await;
        attempt += 1;
    }
}

pub(super) async fn kitsu_json(url: &str) -> Result<Value, String> {
    let client = metadata_client(&KITSU_CLIENT, "Kitsu", "Kurogane/0.1.5")?;
    metadata_json(
        "Kitsu",
        || async move { client.get(url).header(reqwest::header::ACCEPT, "application/vnd.api+json") },
        |attempt| Duration::from_millis(300 * (1 << attempt)),
        |response| retry_after(response).unwrap_or(1).clamp(1, 30),
    )
    .await
}

fn filler_client() -> Result<&'static reqwest::Client, ProviderError> {
    cached_client(&FILLER_CLIENT, "filler metadata", || {
        reqwest::Client::builder()
            .user_agent("Kurogane/0.1.8 (episode filler metadata)")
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
    let response = metadata_client(&ANIZIP_CLIENT, "AniZip", "Kurogane/0.1.5")?
        .get(&endpoint)
        .send()
        .await
        .map_err(|error| format!("AniZip request failed: {error}"))?;

    if response.status().as_u16() == 404 {
        return Ok(None);
    }
    if response.status().as_u16() == 429 {
        let delay = retry_after(&response).unwrap_or(2).clamp(1, 30);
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
    let client = metadata_client(&NOGITSU_CLIENT, "Nogitsu", "Kurogane/0.1.5 (episode artwork)")?;
    metadata_json(
        "Nogitsu",
        || async move {
            wait_for_nogitsu_slot().await;
            client.get(url)
        },
        |attempt| Duration::from_millis(400 * u64::from(attempt + 1)),
        |response| {
            retry_after(response)
                .or_else(|| header(response, "ratelimit-reset")?.parse().ok())
                .unwrap_or(2)
                .clamp(1, 60)
        },
    )
    .await
}


#[cfg(test)]
mod tests {
    use super::{get_text_with_policy, scraper_client};
    use std::io::{Read, Write};
    use std::net::TcpListener;
    use std::thread;
    use std::time::Duration;

    fn test_server(responses: Vec<(u64, u16, &'static str)>) -> (String, thread::JoinHandle<()>) {
        test_server_with_headers(responses, "")
    }

    fn test_server_with_headers(
        responses: Vec<(u64, u16, &'static str)>,
        headers: &'static str,
    ) -> (String, thread::JoinHandle<()>) {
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
                        "HTTP/1.1 {status} {reason}\r\n{headers}Content-Length: {}\r\nConnection: close\r\n\r\n{body}",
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
    fn redirects_stay_on_https_anime3rb_hosts() {
        let url = |value: &str| reqwest::Url::parse(value).unwrap();
        let page = url("https://anime3rb.com/titles/old-name");
        assert!(super::redirect_allowed(&page, &url("https://anime3rb.com/titles/new-name")));
        assert!(super::redirect_allowed(&page, &url("https://www.anime3rb.com/titles/new-name")));
        assert!(super::redirect_allowed(&url("https://video.vid3rb.com/player?id=1"), &url("https://vid3rb.com/player?id=1")));
        let image = url("https://images.example-cdn.test/poster.jpg");
        assert!(super::redirect_allowed(&image, &url("https://images.example-cdn.test/poster-2.jpg")));
        assert!(!super::redirect_allowed(&page, &url("http://anime3rb.com/titles/new-name")));
        assert!(!super::redirect_allowed(&page, &url("https://evil.example/titles/new-name")));
        assert!(!super::redirect_allowed(&page, &url("https://user:pass@anime3rb.com/titles/x")));
        assert!(!super::redirect_allowed(&page, &url("https://anime3rb.com:8443/titles/x")));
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
            "test-network-timeout",
            "https://anime3rb.com",
        )
        .await
        .unwrap();
        assert_eq!(body, "ok");
        worker.join().unwrap();
    }

    #[tokio::test]
    async fn does_not_retry_a_permanent_client_error() {
        let (url, worker) = test_server(vec![(0, 404, "missing")]);
        let client = reqwest::Client::new();
        let error = get_text_with_policy(
            &client,
            &url,
            Duration::from_secs(1),
            3,
            "test-network-not-found",
            "https://anime3rb.com",
        )
        .await
        .unwrap_err();
        assert!(error.starts_with("HTTP 404"), "unexpected error: {error}");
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
            "test-network-http-error",
            "https://anime3rb.com",
        )
        .await
        .unwrap_err();
        assert!(error.starts_with("HTTP 503"), "unexpected upstream error: {error}");
        worker.join().unwrap();
    }

    #[tokio::test]
    async fn a_cloudflare_check_is_reported_once_and_not_retried() {
        // Only one response is queued: a retry would hang on accept().
        let (url, worker) = test_server_with_headers(
            vec![(0, 403, "<title>Just a moment...</title>")],
            "cf-mitigated: challenge\r\n",
        );
        let client = reqwest::Client::new();
        let error = get_text_with_policy(
            &client,
            &url,
            Duration::from_secs(1),
            3,
            "test-network-challenge",
            "https://anime3rb.com",
        )
        .await
        .unwrap_err();
        assert!(error.starts_with(super::CHALLENGE_ERROR), "unexpected error: {error}");
        worker.join().unwrap();
    }
}
