use serde::Serialize;
use std::collections::HashMap;
use std::future::Future;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

const FAILURE_THRESHOLD: u32 = 3;
const CIRCUIT_OPEN_DURATION: Duration = Duration::from_secs(30);
const INITIAL_BACKOFF_MS: u64 = 200;
const MAX_BACKOFF_MS: u64 = 4_000;

static PROVIDERS: OnceLock<Mutex<HashMap<String, ProviderRuntime>>> = OnceLock::new();
static JITTER_SEQUENCE: AtomicU64 = AtomicU64::new(0);

/// Why one provider operation failed. Permanent failures (for example a 404
/// for one missing asset) are not retried and do not count against the
/// provider's circuit, because the provider itself answered.
pub struct RequestFailure {
    message: String,
    retryable: bool,
}

impl RequestFailure {
    pub fn retryable(message: impl Into<String>) -> Self {
        Self { message: message.into(), retryable: true }
    }

    pub fn permanent(message: impl Into<String>) -> Self {
        Self { message: message.into(), retryable: false }
    }
}

#[derive(Default)]
struct ProviderRuntime {
    consecutive_failures: u32,
    last_success_at: Option<u64>,
    last_failure_at: Option<u64>,
    last_error: Option<String>,
    circuit_open_until: Option<u64>,
    recovery_probe_in_flight: bool,
}

#[derive(Serialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum ProviderHealthState {
    Unknown,
    Healthy,
    Degraded,
    Unavailable,
}

#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ProviderHealth {
    pub id: String,
    pub name: String,
    pub status: ProviderHealthState,
    pub consecutive_failures: u32,
    pub last_success_at: Option<u64>,
    pub last_failure_at: Option<u64>,
    pub last_error: Option<String>,
    pub circuit_open_until: Option<u64>,
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis()
        .min(u64::MAX as u128) as u64
}

fn providers() -> &'static Mutex<HashMap<String, ProviderRuntime>> {
    PROVIDERS.get_or_init(|| Mutex::new(HashMap::new()))
}

fn retry_delay(attempt: usize) -> Duration {
    let exponent = attempt.min(5) as u32;
    let base = INITIAL_BACKOFF_MS
        .saturating_mul(1_u64 << exponent)
        .min(MAX_BACKOFF_MS);
    let sequence = JITTER_SEQUENCE.fetch_add(1, Ordering::Relaxed);
    let mut random = now_ms() ^ sequence.wrapping_mul(0x9E37_79B9_7F4A_7C15);
    random ^= random >> 12;
    random ^= random << 25;
    random ^= random >> 27;
    let jitter = random
        .wrapping_mul(0x2545_F491_4F6C_DD1D)
        % (base / 2 + 1);
    Duration::from_millis(base + jitter)
}

fn admit_request(provider_id: &str) -> Result<bool, String> {
    let now = now_ms();
    let mut states = providers()
        .lock()
        .map_err(|_| "Provider reliability state is unavailable".to_owned())?;
    let state = states.entry(provider_id.to_owned()).or_default();

    if let Some(until) = state.circuit_open_until {
        if now < until {
            return Err(format!(
                "Provider '{provider_id}' is temporarily unavailable (circuit open)"
            ));
        }
        if state.recovery_probe_in_flight {
            return Err(format!(
                "Provider '{provider_id}' is checking whether service has recovered"
            ));
        }
        state.recovery_probe_in_flight = true;
        return Ok(true);
    }

    Ok(false)
}

struct RecoveryProbeGuard {
    provider_id: String,
    armed: bool,
}

impl RecoveryProbeGuard {
    fn new(provider_id: &str, is_probe: bool) -> Self {
        Self {
            provider_id: provider_id.to_owned(),
            armed: is_probe,
        }
    }

    fn disarm(&mut self) {
        self.armed = false;
    }
}

impl Drop for RecoveryProbeGuard {
    fn drop(&mut self) {
        if !self.armed {
            return;
        }
        if let Ok(mut states) = providers().lock() {
            if let Some(state) = states.get_mut(&self.provider_id) {
                state.recovery_probe_in_flight = false;
            }
        }
    }
}

pub(crate) fn record_success(provider_id: &str) {
    if let Ok(mut states) = providers().lock() {
        let state = states.entry(provider_id.to_owned()).or_default();
        state.consecutive_failures = 0;
        state.last_success_at = Some(now_ms());
        state.last_error = None;
        state.circuit_open_until = None;
        state.recovery_probe_in_flight = false;
    }
}

pub(crate) fn record_failure(provider_id: &str, error: &str) {
    if let Ok(mut states) = providers().lock() {
        let state = states.entry(provider_id.to_owned()).or_default();
        state.consecutive_failures = state.consecutive_failures.saturating_add(1);
        state.last_failure_at = Some(now_ms());
        state.last_error = Some(error.chars().take(240).collect());
        state.recovery_probe_in_flight = false;

        if state.consecutive_failures >= FAILURE_THRESHOLD {
            state.circuit_open_until =
                Some(now_ms().saturating_add(CIRCUIT_OPEN_DURATION.as_millis() as u64));
        }
    }
}

/// Retries one logical provider operation. The breaker counts an exhausted
/// operation once, not every internal retry attempt.
pub async fn request_with_retry<T, F, Fut>(
    provider_id: &str,
    attempts: usize,
    mut operation: F,
) -> Result<T, String>
where
    F: FnMut() -> Fut,
    Fut: Future<Output = Result<T, RequestFailure>>,
{
    let is_recovery_probe = admit_request(provider_id)?;
    let mut recovery_probe = RecoveryProbeGuard::new(provider_id, is_recovery_probe);
    let total_attempts = attempts.max(1);
    let mut last_error = None;

    for attempt in 0..total_attempts {
        match operation().await {
            Ok(value) => {
                recovery_probe.disarm();
                record_success(provider_id);
                return Ok(value);
            }
            // The provider responded, so a permanent failure must not be
            // retried or counted. Dropping the guard releases a probe slot.
            Err(error) if !error.retryable => return Err(error.message),
            Err(error) => {
                last_error = Some(error.message);
                if attempt + 1 < total_attempts {
                    tokio::time::sleep(retry_delay(attempt)).await;
                }
            }
        }
    }

    let error = last_error.unwrap_or_else(|| "Provider request failed".to_owned());
    recovery_probe.disarm();
    record_failure(provider_id, &error);
    Err(error)
}

pub fn health_snapshot(provider_id: &str, name: &str) -> ProviderHealth {
    let now = now_ms();
    let state = providers()
        .lock()
        .ok()
        .and_then(|states| states.get(provider_id).map(|value| {
            (
                value.consecutive_failures,
                value.last_success_at,
                value.last_failure_at,
                value.last_error.clone(),
                value.circuit_open_until,
            )
        }));

    let (consecutive_failures, last_success_at, last_failure_at, last_error, open_until) =
        state.unwrap_or_default();
    let circuit_open_until = open_until.filter(|until| *until > now);
    let status = if circuit_open_until.is_some() {
        ProviderHealthState::Unavailable
    } else if consecutive_failures > 0 {
        ProviderHealthState::Degraded
    } else if last_success_at.is_some() {
        ProviderHealthState::Healthy
    } else {
        ProviderHealthState::Unknown
    };

    ProviderHealth {
        id: provider_id.to_owned(),
        name: name.to_owned(),
        status,
        consecutive_failures,
        last_success_at,
        last_failure_at,
        last_error,
        circuit_open_until,
    }
}

#[cfg(test)]
mod tests {
    use super::{health_snapshot, request_with_retry, ProviderHealthState, RequestFailure};

    #[tokio::test]
    async fn retries_transient_failures_and_recovers_health() {
        let mut calls = 0;
        let result = request_with_retry("test-retry-provider", 3, || {
            calls += 1;
            let call = calls;
            async move {
                if call < 3 {
                    Err(RequestFailure::retryable("temporary failure"))
                } else {
                    Ok("catalogue".to_owned())
                }
            }
        })
        .await;

        assert_eq!(result.unwrap(), "catalogue");
        assert_eq!(calls, 3);
        assert_eq!(
            health_snapshot("test-retry-provider", "Test").status,
            ProviderHealthState::Healthy
        );
        assert_eq!(
            health_snapshot("test-retry-provider", "Test").consecutive_failures,
            0
        );
    }

    #[tokio::test]
    async fn opens_the_circuit_after_three_failed_operations_and_rejects_more_requests() {
        for _ in 0..3 {
            let result = request_with_retry("test-breaker-provider", 1, || async {
                Err::<(), _>(RequestFailure::retryable("upstream unavailable"))
            })
            .await;
            assert!(result.is_err());
        }

        assert_eq!(
            health_snapshot("test-breaker-provider", "Test").status,
            ProviderHealthState::Unavailable
        );

        let blocked = request_with_retry("test-breaker-provider", 1, || async {
            Ok::<_, RequestFailure>(())
        })
        .await;
        assert!(blocked.unwrap_err().contains("circuit open"));
    }

    #[tokio::test]
    async fn a_provider_failure_does_not_open_another_providers_circuit() {
        for _ in 0..3 {
            let _ = request_with_retry("test-isolated-open", 1, || async {
                Err::<(), _>(RequestFailure::retryable("offline"))
            }).await;
        }

        let other = request_with_retry("test-isolated-healthy", 1, || async {
            Ok::<_, RequestFailure>("ok")
        }).await;
        assert_eq!(other.unwrap(), "ok");
        assert_eq!(
            health_snapshot("test-isolated-open", "Open").status,
            ProviderHealthState::Unavailable
        );
        assert_eq!(
            health_snapshot("test-isolated-healthy", "Healthy").status,
            ProviderHealthState::Healthy
        );
    }

    #[tokio::test]
    async fn cancelling_a_half_open_probe_releases_the_recovery_slot() {
        let provider_id = "test-cancelled-recovery-probe";
        {
            let mut states = super::providers().lock().unwrap();
            let state = states.entry(provider_id.to_owned()).or_default();
            state.consecutive_failures = 3;
            state.circuit_open_until = Some(super::now_ms().saturating_sub(1));
            state.recovery_probe_in_flight = false;
        }

        let task_provider = provider_id.to_owned();
        let (started_tx, started_rx) = tokio::sync::oneshot::channel();
        let task = tokio::spawn(async move {
            let mut started = Some(started_tx);
            super::request_with_retry(&task_provider, 1, || {
                if let Some(started) = started.take() {
                    let _ = started.send(());
                }
                std::future::pending::<Result<(), RequestFailure>>()
            })
            .await
        });

        started_rx.await.expect("the recovery probe started");
        task.abort();
        let _ = task.await;

        let recovered = super::request_with_retry(provider_id, 1, || async {
            Ok::<_, RequestFailure>("recovered")
        })
        .await;
        assert_eq!(recovered.unwrap(), "recovered");
        assert_eq!(
            super::health_snapshot(provider_id, "Test").status,
            ProviderHealthState::Healthy
        );
    }

    #[tokio::test]
    async fn permanent_failures_are_not_retried_or_counted_against_the_circuit() {
        use std::sync::atomic::{AtomicUsize, Ordering};

        let provider_id = "test-permanent-provider";
        let attempts = AtomicUsize::new(0);
        for _ in 0..5 {
            let result = request_with_retry(provider_id, 3, || async {
                attempts.fetch_add(1, Ordering::SeqCst);
                Err::<(), _>(RequestFailure::permanent("HTTP 404"))
            })
            .await;
            assert_eq!(result.unwrap_err(), "HTTP 404");
        }

        assert_eq!(attempts.load(Ordering::SeqCst), 5);
        let health = health_snapshot(provider_id, "Test");
        assert_eq!(health.status, ProviderHealthState::Unknown);
        assert_eq!(health.consecutive_failures, 0);
    }

    #[test]
    fn providers_without_requests_report_unknown() {
        assert_eq!(
            health_snapshot("test-unknown-provider", "Test").status,
            ProviderHealthState::Unknown
        );
    }
}
