//! Shared plumbing for providers that scrape a website (TopCinema, Akwam,
//! ArabSeed): one HTTP client, size-capped page reads, Cloudflare detection,
//! provider health bookkeeping and poster proxying.
//!
//! A provider describes its site once with a [`Site`] and keeps only its own
//! URL rules and HTML parsers.

use crate::provider_reliability::RequestFailure;
use crate::scrape::parsing::urls::plain_https;
use std::sync::OnceLock;
use std::time::Duration;

pub(crate) const UA: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const PAGE_TYPES: &str = "text/html,application/xhtml+xml,*/*;q=0.8";
const IMAGE_MAX_BYTES: usize = 6 * 1024 * 1024;

/// One scraped website.
pub(crate) struct Site {
    /// Provider id used for health records, e.g. `"akwam"`.
    pub id: &'static str,
    /// Display name used in error messages, e.g. `"Akwam"`.
    pub name: &'static str,
    /// Exact hosts the provider's pages are fetched from.
    pub hosts: &'static [&'static str],
    /// Exact hosts that serve its posters (often a separate CDN).
    pub image_hosts: &'static [&'static str],
    pub max_page_bytes: usize,
}

fn client() -> Result<&'static reqwest::Client, String> {
    static CLIENT: OnceLock<Result<reqwest::Client, String>> = OnceLock::new();
    CLIENT
        .get_or_init(|| {
            reqwest::Client::builder()
                // Pages are canonical; refusing redirects keeps a hostile page
                // from bouncing a request to another host.
                .redirect(reqwest::redirect::Policy::none())
                .user_agent(UA)
                .connect_timeout(Duration::from_secs(8))
                .timeout(Duration::from_secs(30))
                .build()
                .map_err(|error| error.to_string())
        })
        .as_ref()
        .map_err(Clone::clone)
}

fn host_of(url: &reqwest::Url) -> Option<String> {
    url.host_str().map(|host| host.trim_end_matches('.').to_ascii_lowercase())
}

fn retryable_status(status: reqwest::StatusCode) -> bool {
    status == reqwest::StatusCode::TOO_MANY_REQUESTS || status.is_server_error()
}

fn status_failure(name: &str, status: reqwest::StatusCode) -> RequestFailure {
    let message = format!("{name} request failed with HTTP {status}");
    if retryable_status(status) {
        RequestFailure::retryable(message)
    } else {
        RequestFailure::permanent(message)
    }
}

impl Site {
    /// Whether a page URL belongs to this site.
    pub fn owns(&self, url: &reqwest::Url) -> bool {
        plain_https(url) && host_of(url).is_some_and(|host| self.hosts.contains(&host.as_str()))
    }

    pub fn owns_image_host(&self, host: &str) -> bool {
        let host = host.trim_end_matches('.').to_ascii_lowercase();
        self.image_hosts.contains(&host.as_str())
    }

    pub fn layout_changed(&self, flow: &str, expected: &str) -> String {
        format!("{} provider layout changed while parsing {flow}; expected {expected}.", self.name)
    }

    async fn read_body(&self, response: reqwest::Response) -> Result<String, RequestFailure> {
        let name = self.name;
        let max = self.max_page_bytes;
        if response.headers().contains_key("cf-mitigated") {
            return Err(RequestFailure::retryable(format!(
                "{name} is behind a Cloudflare browser check right now"
            )));
        }
        if !response.status().is_success() {
            return Err(status_failure(name, response.status()));
        }
        if response.content_length().is_some_and(|length| length > max as u64) {
            return Err(RequestFailure::permanent(format!(
                "{name} response exceeds the {} MiB limit",
                max / (1024 * 1024)
            )));
        }
        let mut response = response;
        let mut body = Vec::new();
        while let Some(chunk) = response.chunk().await.map_err(|error| {
            RequestFailure::retryable(format!("{name} response could not be read: {error}"))
        })? {
            body.extend_from_slice(&chunk);
            if body.len() > max {
                return Err(RequestFailure::permanent(format!(
                    "{name} response exceeds the {} MiB limit",
                    max / (1024 * 1024)
                )));
            }
        }
        Ok(String::from_utf8_lossy(&body).into_owned())
    }

    fn checked(&self, url: &reqwest::Url) -> Result<(), String> {
        if self.owns(url) {
            Ok(())
        } else {
            Err(format!("Unsupported {} request URL", self.name))
        }
    }

    /// Sends a request for one of the site's pages, and records how it went as
    /// provider health. `urls` are the addresses that must be the site's own.
    async fn page(
        &self,
        urls: &[&reqwest::Url],
        request: impl FnOnce(&reqwest::Client) -> reqwest::RequestBuilder,
    ) -> Result<String, String> {
        let mut request = Some(request);
        crate::provider_reliability::request_with_retry(self.id, 1, || {
            let request = request.take();
            async move {
                for url in urls {
                    self.checked(url).map_err(RequestFailure::permanent)?;
                }
                let request = request.ok_or_else(|| {
                    RequestFailure::permanent("Provider request was already consumed")
                })?;
                let response = request(client().map_err(RequestFailure::permanent)?)
                    .send()
                    .await
                    .map_err(|error| {
                        RequestFailure::retryable(format!("{} request failed: {error}", self.name))
                    })?;
                self.read_body(response).await
            }
        })
        .await
    }

    /// GETs one of the site's pages.
    pub async fn get(&self, url: &reqwest::Url) -> Result<String, String> {
        self.page(&[url], |client| client.get(url.clone()).header("accept", PAGE_TYPES)).await
    }

    /// GETs a page that only answers when it is opened from another page of
    /// the site (Ahwak's player page hides its servers otherwise).
    pub async fn get_with_referer(&self, url: &reqwest::Url, referer: &reqwest::Url) -> Result<String, String> {
        self.page(&[url, referer], |client| {
            client
                .get(url.clone())
                .header("accept", PAGE_TYPES)
                .header("referer", referer.as_str())
        })
        .await
    }

    /// POSTs a form the way the site's own XHR does (same-site Referer and
    /// `X-Requested-With`).
    pub async fn post_form(
        &self,
        url: &reqwest::Url,
        referer: &reqwest::Url,
        form: &[(&str, &str)],
    ) -> Result<String, String> {
        let body = form
            .iter()
            .map(|(key, value)| format!("{}={}", urlencoding::encode(key), urlencoding::encode(value)))
            .collect::<Vec<_>>()
            .join("&");
        let origin = format!("https://{}", host_of(referer).unwrap_or_default());
        self.page(&[url, referer], |client| {
            client
                .post(url.clone())
                .header("accept", "*/*")
                .header("x-requested-with", "XMLHttpRequest")
                .header("referer", referer.as_str())
                .header("origin", origin)
                .header("content-type", "application/x-www-form-urlencoded; charset=UTF-8")
                .body(body)
        })
        .await
    }

    /// Fetches a poster from one of the site's image hosts, with
    /// the site as Referer (hotlink protection rejects the webview's own).
    pub async fn image(&self, value: &str) -> Result<super::ImageData, String> {
        let name = self.name;
        let url = reqwest::Url::parse(value).map_err(|_| format!("Unsupported {name} image URL"))?;
        if !plain_https(&url) || !host_of(&url).is_some_and(|host| self.owns_image_host(&host)) {
            return Err(format!("Unsupported {name} image URL"));
        }
        let referer = format!("https://{}/", self.hosts.first().copied().unwrap_or_default());
        let response = client()?
            .get(url)
            .header("referer", referer)
            .header("accept", "image/avif,image/webp,image/*,*/*;q=0.8")
            .send()
            .await
            .map_err(|error| format!("{name} image request failed: {error}"))?;
        read_image(name, response).await
    }
}

/// An image answer, read no further than the size limit.
pub(crate) async fn read_image(name: &str, mut response: reqwest::Response) -> Result<super::ImageData, String> {
    if !response.status().is_success() {
        return Err(format!("{name} image request failed with HTTP {}", response.status()));
    }
    let too_large = || format!("{name} image exceeds the {} MiB limit", IMAGE_MAX_BYTES / (1024 * 1024));
    if response.content_length().is_some_and(|length| length > IMAGE_MAX_BYTES as u64) {
        return Err(too_large());
    }
    let mime = response
        .headers()
        .get("content-type")
        .and_then(|value| value.to_str().ok())
        .unwrap_or("image/jpeg")
        .to_owned();
    if !mime.to_ascii_lowercase().starts_with("image/") {
        return Err(format!("Unexpected {name} image content type: {mime}"));
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|error| format!("{name} image response could not be read: {error}"))?
    {
        if bytes.len() + chunk.len() > IMAGE_MAX_BYTES {
            return Err(too_large());
        }
        bytes.extend_from_slice(&chunk);
    }
    if bytes.is_empty() {
        return Err(format!("{name} image response was empty"));
    }
    Ok((mime, bytes))
}

#[cfg(test)]
mod tests {
    use super::*;

    const SITE: Site = Site {
        id: "example",
        name: "Example",
        hosts: &["example.com", "www.example.com"],
        image_hosts: &["img.example.com"],
        max_page_bytes: 1024,
    };

    fn url(value: &str) -> reqwest::Url {
        reqwest::Url::parse(value).unwrap()
    }

    #[test]
    fn only_transport_and_upstream_outages_are_retryable() {
        use reqwest::StatusCode;

        assert!(!retryable_status(StatusCode::NOT_FOUND));
        assert!(!retryable_status(StatusCode::BAD_REQUEST));
        assert!(!retryable_status(StatusCode::FORBIDDEN));
        assert!(retryable_status(StatusCode::TOO_MANY_REQUESTS));
        assert!(retryable_status(StatusCode::INTERNAL_SERVER_ERROR));
        assert!(retryable_status(StatusCode::BAD_GATEWAY));
    }

    #[tokio::test]
    async fn ordinary_not_found_responses_do_not_degrade_provider_health() {
        use crate::provider_reliability::{health_snapshot, request_with_retry, ProviderHealthState};

        let provider_id = "site-http-404-test";
        for _ in 0..5 {
            let error = request_with_retry(provider_id, 1, || async {
                Err::<(), _>(status_failure("Example", reqwest::StatusCode::NOT_FOUND))
            })
            .await
            .unwrap_err();
            assert!(error.contains("HTTP 404"));
        }
        let health = health_snapshot(provider_id, "Example");
        assert_eq!(health.status, ProviderHealthState::Unknown);
        assert_eq!(health.consecutive_failures, 0);
    }

    #[test]
    fn a_site_owns_only_its_exact_https_hosts() {
        assert!(SITE.owns(&url("https://example.com/movie/1")));
        assert!(SITE.owns(&url("https://WWW.example.com/")));
        for other in [
            "http://example.com/",
            "https://example.com:8443/",
            "https://user@example.com/",
            "https://evil-example.com/",
            "https://example.com.evil.test/",
            "https://sub.example.com/",
        ] {
            assert!(!SITE.owns(&url(other)), "{other}");
        }
        assert!(SITE.owns_image_host("img.example.com"));
        assert!(!SITE.owns_image_host("example.com"));
    }
}
