//! Anonymous calls share the same upstream quota. Honour both primary and
//! secondary limits without retrying the request or changing credentials.
use super::*;
use reqwest::header::HeaderMap;
use std::sync::atomic::{AtomicI64, Ordering};

pub(in crate::routing) const LIMITED: Error = Error(Failure::Busy, "rate_limited");
static UNTIL: AtomicI64 = AtomicI64::new(0);

pub(in crate::routing) fn github_deadline() -> i64 {
    active(&UNTIL, now())
}

// Clear only the observed, expired window. A different request can extend it
// between the load and the compare-and-exchange.
fn active(until: &AtomicI64, time: i64) -> i64 {
    let mut seen = until.load(Ordering::Acquire);
    while seen > 0 && seen <= time {
        match until.compare_exchange(seen, 0, Ordering::AcqRel, Ordering::Acquire) {
            Ok(_) => return 0,
            Err(newer) => seen = newer,
        }
    }
    seen
}

pub(super) fn reset(status: u16, headers: &HeaderMap, time: i64) -> Option<i64> {
    let header = |k: &str| headers.get(k).and_then(|s| s.to_str().ok());
    let exhausted = header("x-ratelimit-remaining") == Some("0");
    let wait = header("retry-after");
    if status != 429 && !(status == 403 && (exhausted || wait.is_some())) {
        return None;
    }
    let primary = exhausted
        .then(|| header("x-ratelimit-reset")?.parse::<i64>().ok())
        .flatten();
    let secondary = wait.and_then(|s| {
        s.parse::<i64>()
            .ok()
            .map(|n| time.saturating_add(n))
            .or_else(|| {
                Some(
                    httpdate::parse_http_date(s)
                        .ok()?
                        .duration_since(std::time::UNIX_EPOCH)
                        .ok()?
                        .as_secs() as i64,
                )
            })
    });
    Some(
        primary
            .into_iter()
            .chain(secondary)
            .filter(|d| *d > time)
            .max()
            .unwrap_or(time + 60),
    )
}

pub(super) fn check(response: &reqwest::Response) -> Result<()> {
    observe(response.status().as_u16(), response.headers())
}

// Exercise the same rate window with the existing on-disk lab transport.
#[cfg(all(feature = "lab", debug_assertions))]
pub(super) fn fixture(seconds: u64) -> Result<()> {
    ensure((1..=30).contains(&seconds), BAD)?;
    let mut headers = HeaderMap::new();
    headers.insert("retry-after", seconds.into());
    observe(429, &headers)
}

fn observe(status: u16, headers: &HeaderMap) -> Result<()> {
    if let Some(t) = reset(status, headers, now()) {
        UNTIL.fetch_max(t, Ordering::Release);
        return Err(LIMITED);
    }
    ensure(
        status != 403,
        Error(Failure::Forbidden, "upstream_forbidden"),
    )
}

#[test]
fn stale_deadlines_are_cleared() {
    let clock = AtomicI64::new(9);
    assert_eq!(active(&clock, 8), 9);
    assert_eq!(active(&clock, 9), 0);
    assert_eq!(clock.load(Ordering::Acquire), 0);
    clock.fetch_max(15, Ordering::Release);
    assert_eq!(active(&clock, 10), 15);
    assert_eq!(active(&clock, 16), 0);
}

#[test]
fn reset_headers() {
    let mut h = HeaderMap::new();
    assert_eq!(reset(403, &h, 5), None);
    assert_eq!(reset(429, &h, 5), Some(65));
    h.insert("x-ratelimit-remaining", "0".parse().unwrap());
    h.insert("x-ratelimit-reset", "103".parse().unwrap());
    assert_eq!(reset(403, &h, 5), Some(103));
    h.insert("retry-after", "240".parse().unwrap());
    assert_eq!(reset(429, &h, 5), Some(245));
    assert_eq!(reset(200, &h, 5), None);
}
