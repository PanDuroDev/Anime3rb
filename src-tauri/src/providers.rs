use crate::provider_reliability::{
    health_snapshot as provider_health_snapshot, ProviderHealth, ProviderHealthState,
};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::future::Future;
use std::pin::Pin;
use std::sync::OnceLock;
use tauri::AppHandle;

pub mod cno;
pub(crate) mod akwam;
pub(crate) mod arabseed;
pub(crate) mod dailymotion;
pub(crate) mod embeds;
pub(crate) mod site;
pub(crate) mod topcinema;
pub(crate) mod wyn;
pub(crate) mod qesset;
pub(crate) mod youtube;

pub type AdapterFuture<'a, T> = Pin<Box<dyn Future<Output = Result<T, String>> + Send + 'a>>;

/// An image's MIME type and its bytes.
pub type ImageData = (String, Vec<u8>);

pub const ANIME3RB_PROVIDER_ID: &str = "anime3rb";

/// Optional providers ship on. Setting their environment variable to
/// `0`, `false`, `no` or `off` hides one again, e.g. while a site is down.
pub(crate) fn provider_flag_enabled(name: &str) -> bool {
    flag_value_enabled(std::env::var(name).ok().as_deref())
}

fn flag_value_enabled(value: Option<&str>) -> bool {
    !value.is_some_and(|value| {
        matches!(value.trim().to_ascii_lowercase().as_str(), "0" | "false" | "no" | "off")
    })
}

/// Product features a source can expose. Screens use these flags to hide
/// controls that the selected provider cannot serve.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum Capability {
    Movies,
    Series,
    Anime,
    Subtitles,
    Servers,
    Embeds,
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Capabilities {
    pub movies: bool,
    pub series: bool,
    pub anime: bool,
    pub subtitles: bool,
    pub servers: bool,
    pub embeds: bool,
}

impl Capabilities {
    pub const fn none() -> Self {
        Self {
            movies: false,
            series: false,
            anime: false,
            subtitles: false,
            servers: false,
            embeds: false,
        }
    }

    /// Anime3rb serves titles/episodes and multiple player servers, but does
    /// not currently expose provider-supplied subtitle tracks.
    pub const fn anime3rb() -> Self {
        Self {
            movies: true,
            series: true,
            anime: true,
            subtitles: false,
            servers: true,
            embeds: true,
        }
    }

    /// CNo covers movies and series, serves provider subtitle tracks and
    /// exposes both HLS servers and third-party embeds. It is not an anime
    /// catalog.
    pub const fn cno() -> Self {
        Self {
            movies: true,
            series: true,
            anime: false,
            subtitles: true,
            servers: true,
            embeds: true,
        }
    }

    /// TopCinema covers movies and series and exposes iframe embeds only; it
    /// never serves a direct HLS/MP4 URL or provider subtitle tracks.
    pub const fn topcinema() -> Self {
        Self {
            movies: true,
            series: true,
            anime: false,
            subtitles: false,
            servers: true,
            embeds: true,
        }
    }

    /// Ahwak TV covers its movie and series catalogue and exposes iframe
    /// embeds only; no direct HLS/MP4 URL and no provider subtitle tracks.
    pub const fn wyn() -> Self {
        Self {
            movies: true,
            series: true,
            anime: false,
            subtitles: false,
            servers: true,
            embeds: true,
        }
    }

    /// Dailymotion here is a list of series from their own channels. Episodes
    /// play from Dailymotion's page (episode_page.rs).
    pub const fn dailymotion() -> Self {
        Self {
            movies: false,
            series: true,
            anime: false,
            subtitles: false,
            servers: false,
            embeds: true,
        }
    }

    /// YouTube here is a list of official series, in YouTube's own player.
    pub const fn youtube() -> Self {
        Self {
            movies: false,
            series: true,
            anime: false,
            subtitles: false,
            servers: false,
            embeds: true,
        }
    }

    pub const fn supports(self, capability: Capability) -> bool {
        match capability {
            Capability::Movies => self.movies,
            Capability::Series => self.series,
            Capability::Anime => self.anime,
            Capability::Subtitles => self.subtitles,
            Capability::Servers => self.servers,
            Capability::Embeds => self.embeds,
        }
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ProviderEntry {
    pub id: String,
    pub name: String,
    pub capabilities: Capabilities,
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum MediaKind {
    Movie,
    Series,
    Anime,
}

/// Provider-neutral work. It deliberately carries no Anime3rb page shape,
/// filler data or Kitsu metadata; adapters map their own payloads into this.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct MediaWork {
    pub id: String,
    pub provider: String,
    pub kind: MediaKind,
    pub title: String,
    pub url: String,
    pub image: String,
    pub description: String,
    pub genres: Vec<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PlaybackItem {
    pub id: String,
    pub work_id: String,
    pub number: u32,
    pub title: String,
    pub url: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SubtitleTrack {
    #[serde(default)]
    pub id: String,
    pub label: String,
    pub language: String,
    pub url: String,
    #[serde(default)]
    pub format: String,
    #[serde(default)]
    pub is_default: bool,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AudioTrack {
    #[serde(default)]
    pub id: String,
    pub label: String,
    pub language: String,
    #[serde(default)]
    pub is_default: bool,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TranscriptCue {
    pub start: f64,
    pub end: f64,
    pub text: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Transcript {
    pub label: String,
    pub language: String,
    pub cues: Vec<TranscriptCue>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PlaybackOffer {
    pub label: String,
    pub resolution: Option<u32>,
    pub url: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mime: Option<String>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub headers: BTreeMap<String, String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub referer: Option<String>,
    pub server: Option<String>,
    pub embed: bool,
    pub subtitles: Vec<SubtitleTrack>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub audio_tracks: Vec<AudioTrack>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub transcript: Option<Transcript>,
}

/// Adapter contract for every content operation. The Tauri commands only
/// resolve the provider and delegate; provider URLs, requests and parsers stay
/// behind this boundary.
///
/// # The contract
///
/// * [`ProviderAdapter::entry`] names the provider: a stable lowercase slug
///   id (it is stored in saved items and URLs, so it never changes), a display
///   name and the [`Capabilities`] screens use to hide what it cannot serve.
/// * Every operation has a default that fails with "Provider does not
///   implement …" (or returns an empty/`None` value for optional
///   enrichment), so an adapter implements only what its site offers.
/// * Errors are plain `String`s shown to people, never panics. Network
///   requests go through `provider_reliability`, which records each
///   provider's health, retries and opens its circuit after repeated failures.
/// * [`ProviderAdapter::search`] returns the site's own ranking; the `search`
///   command cleans the query, retries Arabic spellings and ranks the results.
///   The webview asks every provider at once (each with its own timeout) and
///   merges the answers into one list (`src/lib/unified-search.ts`), so an
///   adapter never searches other providers itself.
///
/// # Adding a provider
///
/// 1. A module under `providers/` with the adapter (most sites can build on
///    [`site::Site`] for hosts, images and requests).
/// 2. One line in [`OPTIONAL_PROVIDERS`], with its environment flag.
/// 3. Its entry in `src/lib/provider-definitions.ts` (hosts and URL
///    identity), with the same id, name and anime flag, in the same order. The
///    `frontend_definitions_match_the_registry` test checks this.
/// 4. Run the shared contract suite on it (`assert_provider_contract`).
///
/// Search, Settings, health and the provider menus pick it up from the
/// registry with no further changes.
pub trait ProviderAdapter: Send + Sync {
    fn entry(&self) -> ProviderEntry;

    /// Optional active probe used when the provider has no recorded requests yet.
    fn health_check(&self) -> AdapterFuture<'_, ()> {
        Box::pin(async { Err("Provider does not implement a health check".to_owned()) })
    }

    fn home(&self) -> AdapterFuture<'_, crate::scrape::Home> {
        Box::pin(async { Err("Provider does not implement home".to_owned()) })
    }
    fn browse_filters(&self) -> AdapterFuture<'_, crate::scrape::BrowseFilterOptions> {
        Box::pin(async { Err("Provider does not implement browse filters".to_owned()) })
    }
    fn browse(
        &self,
        page: u32,
        genre: Option<String>,
        catalog_type: Option<String>,
        sort_value: Option<String>,
        ascending: Option<bool>,
    ) -> AdapterFuture<'_, crate::scrape::BrowseResult> {
        Box::pin(async { Err("Provider does not implement browse".to_owned()) })
    }
    fn search(&self, _query: String) -> AdapterFuture<'_, Vec<crate::scrape::Card>> {
        Box::pin(async { Err("Provider does not implement search".to_owned()) })
    }
    fn anime(&self, _url: String) -> AdapterFuture<'_, crate::scrape::Anime> {
        Box::pin(async { Err("Provider does not implement anime details".to_owned()) })
    }
    fn episode(&self, _app: AppHandle, _url: String) -> AdapterFuture<'_, crate::scrape::EpisodeData> {
        Box::pin(async { Err("Provider does not implement episode playback".to_owned()) })
    }
    fn episode_catalog_thumbnail(
        &self,
        _anime_url: String,
        _anime_name: String,
        _episode_number: u32,
    ) -> AdapterFuture<'_, String> {
        Box::pin(async { Err("Provider does not implement episode artwork".to_owned()) })
    }
    fn thumbnail_info(&self, _url: String) -> AdapterFuture<'_, crate::scrape::ThumbnailData> {
        Box::pin(async { Err("Provider does not implement thumbnail metadata".to_owned()) })
    }
    fn thumbnail_vtt(&self, _url: String) -> AdapterFuture<'_, String> {
        Box::pin(async { Err("Provider does not implement thumbnail tracks".to_owned()) })
    }
    fn subtitle_track(&self, _url: String, _format: String) -> AdapterFuture<'_, String> {
        Box::pin(async { Err("Provider does not implement subtitle tracks".to_owned()) })
    }
    fn image(&self, _url: String) -> AdapterFuture<'_, ImageData> {
        Box::pin(async { Err("Provider does not implement image proxying".to_owned()) })
    }
    /// Poster hosts this provider serves through [`ProviderAdapter::image`].
    /// The webview's image command has no provider argument, so it asks every
    /// registered provider.
    fn owns_image_host(&self, _host: &str) -> bool {
        false
    }
    fn anime_metadata(
        &self,
        _anime_url: String,
        _anime_name: String,
    ) -> AdapterFuture<'_, Option<crate::scrape::AnimeMetadata>> {
        Box::pin(async { Ok(None) })
    }
    fn anime_schedule(
        &self,
        _anime_url: String,
        _anime_name: String,
        _today: String,
    ) -> AdapterFuture<'_, crate::scrape::AnimeSchedule> {
        Box::pin(async {
            Ok(crate::scrape::AnimeSchedule {
                matched: false,
                provider_url: None,
                episodes: Vec::new(),
            })
        })
    }
    fn filler_classifications(
        &self,
        _anime_url: String,
        _anime_name: String,
    ) -> AdapterFuture<'_, std::collections::HashMap<u32, crate::scrape::FillerInfo>> {
        Box::pin(async { Ok(std::collections::HashMap::new()) })
    }

    fn work(&self, _url: String) -> AdapterFuture<'_, Option<MediaWork>> {
        Box::pin(async { Ok(None) })
    }
    fn playback_items(&self, _work: MediaWork) -> AdapterFuture<'_, Option<Vec<PlaybackItem>>> {
        Box::pin(async { Ok(None) })
    }
    fn playback_offers(
        &self,
        _app: AppHandle,
        _item: PlaybackItem,
    ) -> AdapterFuture<'_, Option<Vec<PlaybackOffer>>> {
        Box::pin(async { Ok(None) })
    }
}

/// Registered Anime3rb adapter. Its ProviderAdapter implementation is kept
/// with the provider scraper so generic command handlers never own host logic.
pub struct Anime3rbAdapter;

/// The registered providers, in registration order: that order is the
/// order Settings lists them in and the order a search across providers reads
/// their results side by side, so it is kept rather than sorted by id.
#[derive(Default)]
pub struct ProviderRegistry {
    adapters: Vec<(String, Box<dyn ProviderAdapter>)>,
}

impl ProviderRegistry {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn register(&mut self, adapter: Box<dyn ProviderAdapter>) -> Result<(), String> {
        let entry = adapter.entry();
        let id = entry.id.trim();
        if id.is_empty() {
            return Err("A provider must have a non-empty id".to_owned());
        }
        if self.adapters.iter().any(|(registered, _)| registered == id) {
            return Err(format!("Provider '{id}' is already registered"));
        }
        self.adapters.push((id.to_owned(), adapter));
        Ok(())
    }

    pub fn get(&self, id: &str) -> Result<&dyn ProviderAdapter, String> {
        self.adapters
            .iter()
            .find(|(registered, _)| registered == id)
            .map(|(_, adapter)| adapter.as_ref())
            .ok_or_else(|| format!("Unknown provider '{id}'"))
    }

    /// Every provider's entry, in registration order.
    pub fn entries(&self) -> Vec<ProviderEntry> {
        self.adapters
            .iter()
            .map(|(_, adapter)| adapter.entry())
            .collect()
    }

    pub fn supports(&self, id: &str, capability: Capability) -> Result<bool, String> {
        Ok(self.get(id)?.entry().capabilities.supports(capability))
    }

    /// The id of the provider that proxies posters from `host`.
    pub fn image_provider(&self, host: &str) -> Option<&str> {
        self.adapters
            .iter()
            .find(|(_, adapter)| adapter.owns_image_host(host))
            .map(|(id, _)| id.as_str())
    }
}

static REGISTRY: OnceLock<ProviderRegistry> = OnceLock::new();

/// A provider that ships on and can be hidden with an environment flag.
struct OptionalProvider {
    flag: &'static str,
    adapter: fn() -> Box<dyn ProviderAdapter>,
}

/// Every provider besides Anime3rb, in Settings order (the registry keeps it).
/// Adding a provider is one module plus one line here (and its entry in
/// src/lib/provider-definitions.ts); see [`ProviderAdapter`].
const OPTIONAL_PROVIDERS: &[OptionalProvider] = &[
    OptionalProvider { flag: cno::ENABLE_FLAG, adapter: || Box::new(cno::CnoAdapter) },
    OptionalProvider { flag: topcinema::ENABLE_FLAG, adapter: || Box::new(topcinema::TopCinemaAdapter) },
    OptionalProvider { flag: akwam::ENABLE_FLAG, adapter: || Box::new(akwam::AkwamAdapter) },
    OptionalProvider { flag: arabseed::ENABLE_FLAG, adapter: || Box::new(arabseed::ArabSeedAdapter) },
    OptionalProvider { flag: wyn::ENABLE_FLAG, adapter: || Box::new(wyn::WynAdapter) },
    OptionalProvider { flag: qesset::ENABLE_FLAG, adapter: || Box::new(qesset::QessetAdapter) },
    OptionalProvider { flag: youtube::ENABLE_FLAG, adapter: || Box::new(youtube::YouTubeAdapter) },
    OptionalProvider { flag: dailymotion::ENABLE_FLAG, adapter: || Box::new(dailymotion::DailymotionAdapter) },
];

fn build_registry(enabled: impl Fn(&str) -> bool) -> ProviderRegistry {
    let mut registry = ProviderRegistry::new();
    registry
        .register(Box::new(Anime3rbAdapter))
        .expect("the Anime3rb adapter is registered exactly once");
    for provider in OPTIONAL_PROVIDERS.iter().filter(|provider| enabled(provider.flag)) {
        registry
            .register((provider.adapter)())
            .expect("each optional provider is registered exactly once");
    }
    registry
}

pub fn registry() -> &'static ProviderRegistry {
    REGISTRY.get_or_init(|| build_registry(provider_flag_enabled))
}

/// Resolve a command's optional provider id. Omitting it keeps the existing
/// Anime3rb behaviour for every current caller.
pub fn resolve(provider: Option<&str>) -> Result<&'static dyn ProviderAdapter, String> {
    registry().get(provider.unwrap_or(ANIME3RB_PROVIDER_ID))
}

/// Images have no provider argument in the webview, so route a poster to the
/// registered provider that owns its host.
pub fn provider_for_image_url(url: &str) -> Option<&'static str> {
    registry().image_provider(reqwest::Url::parse(url).ok()?.host_str()?)
}

/// Capability lookup for optional enrichment. Unknown providers still error;
/// a known provider that lacks the capability returns `false`.
pub fn supports(provider: Option<&str>, capability: Capability) -> Result<bool, String> {
    registry().supports(provider.unwrap_or(ANIME3RB_PROVIDER_ID), capability)
}

#[tauri::command]
pub fn provider_registry() -> Vec<ProviderEntry> {
    registry().entries()
}

#[cfg(test)]
mod contract_tests {
    use super::*;
    use serde_json::Value;

    struct FakeProvider {
        entry: ProviderEntry,
        work: Option<MediaWork>,
    }

    impl ProviderAdapter for FakeProvider {
        fn entry(&self) -> ProviderEntry {
            self.entry.clone()
        }

        fn work(&self, _url: String) -> AdapterFuture<'_, Option<MediaWork>> {
            let work = self.work.clone();
            Box::pin(async move { Ok(work) })
        }
    }

    fn fake(
        id: &str,
        capabilities: Capabilities,
        work: Option<MediaWork>,
    ) -> Box<dyn ProviderAdapter> {
        Box::new(FakeProvider {
            entry: ProviderEntry {
                id: id.to_owned(),
                name: format!("Fake {id}"),
                capabilities,
            },
            work,
        })
    }

    fn work(kind: MediaKind) -> MediaWork {
        MediaWork {
            id: "work-1".to_owned(),
            provider: "fake-full".to_owned(),
            kind,
            title: "Example Work".to_owned(),
            url: "https://example.test/work/1".to_owned(),
            image: "https://example.test/work/1.jpg".to_owned(),
            description: String::new(),
            genres: Vec::new(),
        }
    }


    #[test]
    fn playback_offer_metadata_is_optional_and_serializes_with_the_shared_contract() {
        let legacy: PlaybackOffer = serde_json::from_value(serde_json::json!({
            "label": "720p",
            "resolution": 720,
            "url": "https://cdn.example/stream.m3u8",
            "server": null,
            "embed": false,
            "subtitles": []
        })).expect("legacy offers remain readable");
        assert_eq!(legacy.mime, None);
        assert!(legacy.headers.is_empty());
        assert_eq!(legacy.referer, None);

        let offer = PlaybackOffer {
            label: "1080p".to_owned(),
            resolution: Some(1080),
            url: "https://cdn.example/master.m3u8".to_owned(),
            mime: Some("application/vnd.apple.mpegurl".to_owned()),
            headers: BTreeMap::from([("authorization".to_owned(), "Bearer token".to_owned())]),
            referer: Some("https://provider.example/watch".to_owned()),
            server: None,
            embed: false,
            subtitles: vec![SubtitleTrack {
                id: "ar-vtt".to_owned(),
                label: "Arabic".to_owned(),
                language: "ar".to_owned(),
                url: "https://cdn.example/subtitles/ar.vtt".to_owned(),
                format: "vtt".to_owned(),
                is_default: true,
            }],
            audio_tracks: vec![AudioTrack {
                id: "ja".to_owned(),
                label: "Japanese".to_owned(),
                language: "ja".to_owned(),
                is_default: true,
            }],
            transcript: Some(Transcript {
                label: "Transcript".to_owned(),
                language: "ar".to_owned(),
                cues: vec![TranscriptCue {
                    start: 1.25,
                    end: 2.5,
                    text: "Caption".to_owned(),
                }],
            }),
        };
        let value = serde_json::to_value(offer).expect("offer serializes");
        assert_eq!(value["mime"], "application/vnd.apple.mpegurl");
        assert_eq!(value["headers"]["authorization"], "Bearer token");
        assert_eq!(value["referer"], "https://provider.example/watch");
        assert_eq!(value["subtitles"][0]["format"], "vtt");
        assert_eq!(value["subtitles"][0]["isDefault"], true);
        assert_eq!(value["audioTracks"][0]["language"], "ja");
        assert_eq!(value["transcript"]["cues"][0]["start"], 1.25);
    }

    fn assert_no_provider_specific_keys(value: &Value) {
        const FORBIDDEN: &[&str] = &[
            "animeUrl",
            "episodeUrl",
            "filler",
            "kitsu",
            "anime3rb",
            "vid3rb",
            "thumbnailPage",
        ];
        if let Some(object) = value.as_object() {
            for key in object.keys() {
                assert!(
                    !FORBIDDEN.contains(&key.as_str()),
                    "generic model leaked provider-specific field '{key}'"
                );
            }
        }
    }

    /// One suite every adapter must satisfy. Fakes exercise both the populated
    /// and the capability-gated paths without touching a live provider.
    async fn assert_provider_contract(adapter: &dyn ProviderAdapter) {
        let entry = adapter.entry();
        assert!(!entry.id.trim().is_empty());
        assert!(!entry.name.trim().is_empty());
        assert!(
            entry
                .id
                .chars()
                .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-'),
            "provider ids must be stable lowercase slugs"
        );

        let capabilities = entry.capabilities;
        assert!(
            capabilities.movies || capabilities.series || capabilities.anime,
            "a provider must expose at least one media kind"
        );

        let serialized_entry = serde_json::to_value(&entry).expect("entry serializes");
        assert_eq!(serialized_entry["id"], entry.id);
        assert!(serialized_entry["capabilities"].is_object());
        assert_no_provider_specific_keys(&serialized_entry);

        if let Ok(Some(work)) = adapter.work("https://example.test/work/1".to_owned()).await {
            assert_eq!(work.provider, entry.id);
            assert!(!work.id.is_empty());
            assert!(!work.title.trim().is_empty());
            assert!(!work.url.is_empty());
            match work.kind {
                MediaKind::Movie => assert!(capabilities.movies),
                MediaKind::Series => assert!(capabilities.series),
                MediaKind::Anime => assert!(capabilities.anime),
            }
            assert_no_provider_specific_keys(
                &serde_json::to_value(&work).expect("work serializes"),
            );
        }
    }

    #[tokio::test]
    async fn two_fake_providers_pass_the_shared_contract_suite() {
        let full = fake(
            "fake-full",
            Capabilities {
                movies: true,
                series: true,
                anime: true,
                subtitles: true,
                servers: true,
                embeds: true,
            },
            Some(work(MediaKind::Anime)),
        );
        let movies_only = fake(
            "fake-movies",
            Capabilities {
                movies: true,
                ..Capabilities::none()
            },
            None,
        );

        assert_provider_contract(full.as_ref()).await;
        assert_provider_contract(movies_only.as_ref()).await;
    }

    #[test]
    fn registry_routes_by_provider_id_and_rejects_unknown_ids() {
        let mut registry = ProviderRegistry::new();
        registry
            .register(fake("fake-full", Capabilities::anime3rb(), None))
            .unwrap();

        assert_eq!(registry.get("fake-full").unwrap().entry().id, "fake-full");
        assert_eq!(registry.entries().len(), 1);
        assert!(registry.get("missing").is_err());
    }

    #[test]
    fn unsupported_capabilities_are_reported_without_breaking_the_provider() {
        let mut registry = ProviderRegistry::new();
        registry
            .register(fake(
                "fake-movies",
                Capabilities {
                    movies: true,
                    ..Capabilities::none()
                },
                None,
            ))
            .unwrap();

        assert!(registry
            .supports("fake-movies", Capability::Movies)
            .unwrap());
        assert!(!registry.supports("fake-movies", Capability::Anime).unwrap());
        assert!(registry.supports("missing", Capability::Anime).is_err());
    }

    #[test]
    fn anime3rb_adapter_is_registered_with_expected_capabilities() {
        let adapter = registry().get(ANIME3RB_PROVIDER_ID).unwrap();
        let entry = adapter.entry();

        assert_eq!(entry.id, ANIME3RB_PROVIDER_ID);
        assert!(entry.capabilities.movies);
        assert!(entry.capabilities.series);
        assert!(entry.capabilities.anime);
        assert!(entry.capabilities.servers);
        assert!(entry.capabilities.embeds);
        assert!(!entry.capabilities.subtitles);
    }

    #[test]
    fn cno_capabilities_match_its_catalog() {
        let capabilities = Capabilities::cno();
        assert!(capabilities.movies);
        assert!(capabilities.series);
        assert!(!capabilities.anime);
        assert!(capabilities.subtitles);
        assert!(capabilities.servers);
        assert!(capabilities.embeds);
    }

    #[tokio::test]
    async fn cno_adapter_passes_the_shared_contract_suite() {
        assert_provider_contract(&cno::CnoAdapter).await;
    }

    #[test]
    fn topcinema_capabilities_match_its_catalog() {
        let capabilities = Capabilities::topcinema();
        assert!(capabilities.movies);
        assert!(capabilities.series);
        assert!(!capabilities.anime);
        assert!(!capabilities.subtitles);
        assert!(capabilities.servers);
        assert!(capabilities.embeds);
    }

    #[tokio::test]
    async fn topcinema_adapter_passes_the_shared_contract_suite() {
        assert_provider_contract(&topcinema::TopCinemaAdapter).await;
    }

    #[test]
    fn wyn_capabilities_match_its_catalog() {
        let capabilities = Capabilities::wyn();
        assert!(capabilities.movies);
        assert!(capabilities.series);
        assert!(!capabilities.anime);
        assert!(!capabilities.subtitles);
        assert!(capabilities.servers);
        assert!(capabilities.embeds);
    }

    #[tokio::test]
    async fn wyn_adapter_passes_the_shared_contract_suite() {
        assert_provider_contract(&wyn::WynAdapter).await;
    }

    #[tokio::test]
    async fn qesset_adapter_passes_the_shared_contract_suite() {
        assert_provider_contract(&qesset::QessetAdapter).await;
    }

    #[tokio::test]
    async fn youtube_adapter_passes_the_shared_contract_suite() {
        assert_provider_contract(&youtube::YouTubeAdapter).await;
    }

    #[tokio::test]
    async fn dailymotion_adapter_passes_the_shared_contract_suite() {
        assert_provider_contract(&dailymotion::DailymotionAdapter).await;
    }

    #[test]
    fn every_optional_provider_registers_once_and_flags_hide_them() {
        let all = build_registry(|_| true);
        let ids: Vec<String> = all.entries().into_iter().map(|entry| entry.id).collect();
        assert_eq!(ids.len(), OPTIONAL_PROVIDERS.len() + 1, "{ids:?}");
        assert!(ids.contains(&ANIME3RB_PROVIDER_ID.to_owned()));
        let flags: std::collections::BTreeSet<&str> = OPTIONAL_PROVIDERS.iter().map(|p| p.flag).collect();
        assert_eq!(flags.len(), OPTIONAL_PROVIDERS.len(), "each provider has its own flag");

        let anime_only = build_registry(|_| false);
        assert_eq!(anime_only.entries().len(), 1);
    }

    #[test]
    fn the_registry_keeps_registration_order() {
        let ids: Vec<String> = build_registry(|_| true).entries().into_iter().map(|entry| entry.id).collect();
        assert_eq!(
            ids,
            ["anime3rb", "cno", "topcinema", "akwam", "arabseed", "wyn", "qesset", "youtube", "dailymotion"]
        );

        let mut registry = ProviderRegistry::new();
        for id in ["zeta", "alpha", "mid"] {
            registry.register(fake(id, Capabilities::anime3rb(), None)).unwrap();
        }
        let ids: Vec<String> = registry.entries().into_iter().map(|entry| entry.id).collect();
        assert_eq!(ids, ["zeta", "alpha", "mid"]);
        assert!(registry.register(fake("alpha", Capabilities::anime3rb(), None)).is_err());
        assert!(registry.register(fake("  ", Capabilities::anime3rb(), None)).is_err());
    }

    /// The webview keeps its own list of providers for URL recognition
    /// (src/lib/provider-definitions.ts). It must name the same providers as
    /// the registry, with the same names and anime flag, in the same order.
    #[test]
    fn frontend_definitions_match_the_registry() {
        const DEFINITIONS: &str = include_str!("../../src/lib/provider-definitions.ts");
        let definition = regex::Regex::new(
            r#"(?m)^const (\w+): ProviderDefinition = \{\s*id: "([^"]+)",\s*name: "([^"]+)",\s*anime: (true|false),"#,
        )
        .unwrap();
        let defined: Vec<(String, String, String, bool)> = definition
            .captures_iter(DEFINITIONS)
            .map(|found| (found[1].to_owned(), found[2].to_owned(), found[3].to_owned(), &found[4] == "true"))
            .collect();
        let order = regex::Regex::new(r"PROVIDER_DEFINITIONS: readonly ProviderDefinition\[\] = \[([^\]]*)\]")
            .unwrap()
            .captures(DEFINITIONS)
            .expect("PROVIDER_DEFINITIONS is declared")[1]
            .split(',')
            .map(|name| name.trim().to_owned())
            .filter(|name| !name.is_empty())
            .collect::<Vec<_>>();

        let listed: Vec<&(String, String, String, bool)> = order
            .iter()
            .map(|variable| {
                defined
                    .iter()
                    .find(|(name, ..)| name == variable)
                    .unwrap_or_else(|| panic!("no definition named {variable}"))
            })
            .collect();
        let entries = build_registry(|_| true).entries();
        assert_eq!(
            listed.iter().map(|(_, id, ..)| id.as_str()).collect::<Vec<_>>(),
            entries.iter().map(|entry| entry.id.as_str()).collect::<Vec<_>>(),
            "provider-definitions.ts lists the registry's providers in its order"
        );
        for (entry, (_, id, name, anime)) in entries.iter().zip(listed) {
            assert_eq!(&entry.name, name, "{id}: display names match");
            assert_eq!(entry.capabilities.anime, *anime, "{id}: the anime flag matches its capabilities");
        }
    }

    struct SlowProbe {
        id: &'static str,
        probes: std::sync::Arc<std::sync::atomic::AtomicUsize>,
    }

    impl ProviderAdapter for SlowProbe {
        fn entry(&self) -> ProviderEntry {
            ProviderEntry { id: self.id.to_owned(), name: self.id.to_owned(), capabilities: Capabilities::anime3rb() }
        }

        fn health_check(&self) -> AdapterFuture<'_, ()> {
            let probes = self.probes.clone();
            Box::pin(async move {
                probes.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
                tokio::time::sleep(std::time::Duration::from_millis(300)).await;
                Err("still down".to_owned())
            })
        }
    }

    #[tokio::test]
    async fn health_probes_run_at_the_same_time_and_keep_registry_order() {
        let probes = std::sync::Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let mut registry = ProviderRegistry::new();
        for id in ["health-test-c", "health-test-a", "health-test-b"] {
            registry
                .register(Box::new(SlowProbe { id, probes: probes.clone() }))
                .unwrap();
        }
        let registry: &'static ProviderRegistry = Box::leak(Box::new(registry));
        let started = std::time::Instant::now();
        let health = health_of(registry).await;
        assert!(
            started.elapsed() < std::time::Duration::from_millis(800),
            "three 300 ms probes ran one after another: {:?}",
            started.elapsed()
        );
        assert_eq!(probes.load(std::sync::atomic::Ordering::SeqCst), 3);
        let ids: Vec<&str> = health.iter().map(|entry| entry.id.as_str()).collect();
        assert_eq!(ids, ["health-test-c", "health-test-a", "health-test-b"]);
    }

    #[test]
    fn posters_route_to_the_provider_that_owns_their_host() {
        let all = build_registry(|_| true);
        assert_eq!(all.image_provider("image.tmdb.org"), Some(cno::CNO_PROVIDER_ID));
        assert_eq!(all.image_provider("topcineema.co"), Some(topcinema::TOPCINEMA_PROVIDER_ID));
        // A poster saved before the site moved.
        assert_eq!(all.image_provider("topcineema.com"), Some(topcinema::TOPCINEMA_PROVIDER_ID));
        assert_eq!(
            all.image_provider("wyn.ahwaktv.net"),
            Some(wyn::WYN_PROVIDER_ID)
        );
        assert_eq!(all.image_provider("qesset.net"), Some(qesset::QESSET_PROVIDER_ID));
        assert_eq!(all.image_provider("i.ytimg.com"), Some(youtube::YOUTUBE_PROVIDER_ID));
        assert_eq!(all.image_provider("s2.dmcdn.net"), Some(dailymotion::DAILYMOTION_PROVIDER_ID));
        assert_eq!(all.image_provider("example.com"), None);
        assert_eq!(build_registry(|_| false).image_provider("image.tmdb.org"), None);
    }

    #[test]
    fn generic_models_serialize_without_anime3rb_specific_fields() {
        let value = serde_json::to_value(work(MediaKind::Anime)).unwrap();
        assert_no_provider_specific_keys(&value);
        assert_eq!(value["provider"], "fake-full");
        assert_eq!(value["kind"], "anime");

        let item = PlaybackItem {
            id: "item-1".to_owned(),
            work_id: "work-1".to_owned(),
            number: 1,
            title: "Episode 1".to_owned(),
            url: "https://example.test/watch/1".to_owned(),
        };
        let item_value = serde_json::to_value(item).unwrap();
        assert_eq!(item_value["workId"], "work-1");
        assert_no_provider_specific_keys(&item_value);

        let offer = PlaybackOffer {
            label: "1080p".to_owned(),
            resolution: Some(1080),
            url: "https://cdn.example.test/1080.m3u8".to_owned(),
            mime: None,
            headers: BTreeMap::new(),
            referer: None,
            server: Some("cdn-a".to_owned()),
            embed: false,
            subtitles: vec![SubtitleTrack {
                id: "en-vtt".to_owned(),
                label: "English".to_owned(),
                language: "en".to_owned(),
                url: "https://cdn.example.test/en.vtt".to_owned(),
                format: "vtt".to_owned(),
                is_default: true,
            }],
            audio_tracks: Vec::new(),
            transcript: None,
        };
        let offer_value = serde_json::to_value(offer).unwrap();
        assert_eq!(offer_value["resolution"], 1080);
        assert_no_provider_specific_keys(&offer_value);
    }
}

/// The longest one provider's health probe may hold up the Settings list.
const HEALTH_PROBE_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(12);

#[tauri::command]
pub async fn provider_health() -> Vec<ProviderHealth> {
    health_of(registry()).await
}

/// Every provider's health, in registration order. Providers with no recorded
/// requests are probed at the same time, each within
/// [`HEALTH_PROBE_TIMEOUT`], so one slow or hung provider no longer delays the
/// others' rows (they used to be probed one after another).
async fn health_of(registry: &'static ProviderRegistry) -> Vec<ProviderHealth> {
    let entries = registry.entries();
    let mut probes = tokio::task::JoinSet::new();
    for entry in &entries {
        if provider_health_snapshot(&entry.id, &entry.name).status != ProviderHealthState::Unknown {
            continue;
        }
        if let Ok(adapter) = registry.get(&entry.id) {
            probes.spawn(async move {
                let _ = tokio::time::timeout(HEALTH_PROBE_TIMEOUT, adapter.health_check()).await;
            });
        }
    }
    while probes.join_next().await.is_some() {}
    entries
        .iter()
        .map(|entry| provider_health_snapshot(&entry.id, &entry.name))
        .collect()
}
