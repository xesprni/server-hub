//! Bounded token buckets per TCP peer and presented credential. Never trust forwarded headers.
use crate::{config::setting, domain::hash};
use axum::{
    extract::{ConnectInfo, Request},
    http::header,
};
use std::sync::atomic::{AtomicU64, Ordering};
use std::{
    collections::HashMap,
    net::SocketAddr,
    sync::Mutex,
    time::{Duration, Instant},
};
struct Bucket {
    tokens: f64,
    last: Instant,
}
#[derive(Default)]
struct Table {
    entries: HashMap<String, Bucket>,
    sweep: Option<Instant>,
}
impl Table {
    fn take(&mut self, key: String, rate: f64, now: Instant) -> bool {
        if self.sweep.is_none_or(|at| now >= at) {
            self.entries
                .retain(|_, v| now.duration_since(v.last) < Duration::from_secs(60));
            self.sweep = Some(now + Duration::from_secs(15))
        }
        if self.entries.len() >= 16384 && !self.entries.contains_key(&key) {
            return false;
        }
        let bucket = self.entries.entry(key).or_insert(Bucket {
            tokens: 2. * rate,
            last: now,
        });
        let elapsed = now.duration_since(bucket.last).as_secs_f64();
        bucket.last = now;
        bucket.tokens = (bucket.tokens + rate * elapsed).min(2. * rate);
        if bucket.tokens < 1. {
            return false;
        }
        bucket.tokens -= 1.;
        true
    }
}
pub struct Limiter {
    denied: AtomicU64,
    table: Mutex<Table>,
    peer: f64,
    credential: f64,
}
impl Default for Limiter {
    fn default() -> Self {
        Self {
            table: Mutex::default(),
            denied: AtomicU64::new(0),
            peer: setting("PEER_RPS", 2000) as f64,
            credential: setting("CREDENTIAL_RPS", 1000) as f64,
        }
    }
}
impl Limiter {
    pub fn unauthorized(&self) {
        let total = self.denied.fetch_add(1, Ordering::Relaxed) + 1;
        if total == 1 || total.is_multiple_of(256) {
            eprintln!("unauthorized requests since startup: {total}")
        }
    }
    pub fn admit(&self, req: &Request) -> bool {
        let Some(ConnectInfo(addr)) = req.extensions().get::<ConnectInfo<SocketAddr>>() else {
            return false;
        };
        let Ok(mut table) = self.table.lock() else {
            return false;
        };
        let now = Instant::now();
        if !table.take(addr.ip().to_string(), self.peer, now) {
            return false;
        }
        if let Some(key) = req.headers().get(header::AUTHORIZATION) {
            return table.take(hash(key.as_bytes()), self.credential, now);
        }
        true
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn refill_and_bound() {
        let mut t = Table::default();
        let at = Instant::now();
        assert!(t.take("peer".into(), 1., at));
        assert!(t.take("peer".into(), 1., at));
        assert!(!t.take("peer".into(), 1., at));
        assert!(t.take("peer".into(), 1., at + Duration::from_secs(1)))
    }
}
