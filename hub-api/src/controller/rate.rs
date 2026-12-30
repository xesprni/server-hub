//! The public admission table is keyed only by the transport peer. Never trust forwarded headers.
use crate::{config::setting, domain::rate::Budget};
use axum::extract::{ConnectInfo, Request};
use std::{
    net::SocketAddr,
    sync::atomic::{AtomicU64, Ordering},
};
pub struct Limiter {
    denied: AtomicU64,
    peers: Budget,
}
impl Default for Limiter {
    fn default() -> Self {
        Self {
            denied: AtomicU64::new(0),
            peers: Budget::new(setting("PEER_RPS", 2000), 8192),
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

        self.peers.take(&addr.ip().to_string())
    }
}
#[cfg(test)]
mod pressure {
    use super::*;
    use axum::{
        body::Body,
        http::{HeaderValue, header},
    };
    #[test]
    fn other_peers_keep_admission() {
        let limiter = Limiter {
            peers: Budget::new(20000, 8192),
            ..Default::default()
        };
        let mut req = Request::new(Body::empty());
        req.extensions_mut()
            .insert(ConnectInfo("127.0.0.1:3040".parse::<SocketAddr>().unwrap()));
        for i in 0..20000 {
            req.headers_mut().insert(
                header::AUTHORIZATION,
                HeaderValue::from_str(&format!("Bearer lab-only-{i:032}")).unwrap(),
            );
            let _ = limiter.admit(&req);
        }
        assert_eq!(limiter.peers.size(), 1);
        for peer in ["127.0.0.2:3041", "127.0.0.3:3042"] {
            req.extensions_mut()
                .insert(ConnectInfo(peer.parse::<SocketAddr>().unwrap()));
            assert!(limiter.admit(&req), "new peer must retain admission");
        }
    }
}
