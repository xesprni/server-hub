//! Bounded, per-document LRU. Age limits validity, recency only determines
//! eviction. Never cache principals, authorization results or credentials.
use super::*;
use std::{
    collections::HashMap,
    sync::{Arc, LazyLock, Mutex},
    time::{Duration, Instant},
};

const CAPACITY: usize = 24 << 20;
const LIFETIME: Duration = Duration::from_secs(60);
#[derive(Clone)]
pub(super) struct Entry {
    pub doc: Arc<Document>,
    pub digest: String,
    pub pin: String,
}
impl Entry {
    fn size(&self) -> usize {
        self.doc.body.len() + self.doc.format.len() + self.digest.len() + self.pin.len()
    }
}
#[derive(Default)]
struct Documents {
    bytes: usize,
    rows: HashMap<String, (Instant, Instant, Entry)>,
}
impl Documents {
    fn remove(&mut self, key: &str) {
        if let Some((_, _, old)) = self.rows.remove(key) {
            self.bytes -= old.size() + key.len();
        }
    }
    fn get(&mut self, key: &str) -> Option<Entry> {
        let (created, used, entry) = self.rows.get_mut(key)?;
        if created.elapsed() >= LIFETIME {
            self.remove(key);
            return None;
        }
        *used = Instant::now();
        Some(entry.clone())
    }
    fn put(&mut self, key: String, entry: Entry, capacity: usize) {
        let size = entry.size() + key.len();
        if size > capacity {
            return;
        }
        self.remove(&key);
        while self.bytes + size > capacity || self.rows.len() >= 1024 {
            let Some(oldest) = self
                .rows
                .iter()
                .min_by_key(|(_, (created, used, _))| (created.elapsed() < LIFETIME, *used))
                .map(|(k, _)| k.clone())
            else {
                break;
            };
            self.remove(&oldest)
        }
        self.bytes += size;
        let now = Instant::now();
        self.rows.insert(key, (now, now, entry));
    }
}
static CACHE: LazyLock<Mutex<Documents>> = LazyLock::new(Default::default);
pub(super) fn reuse(key: &str) -> Option<Entry> {
    CACHE.lock().ok()?.get(key)
}
pub(super) fn insert(key: String, entry: Entry) {
    if let Ok(mut cache) = CACHE.lock() {
        cache.put(key, entry, CAPACITY)
    }
}

#[test]
fn replacement_expiry_and_lru() {
    let mut cache = Documents::default();
    let entry = Entry {
        doc: Arc::new(Document {
            body: "a".repeat(8),
            format: "x".into(),
            node_count: 0,
            rule_count: 0,
        }),
        digest: String::new(),
        pin: String::new(),
    };
    for key in ["a", "b", "a", "a", "a", "a"] {
        cache.put(key.into(), entry.clone(), 20)
    }
    assert_eq!(cache.bytes, 20);
    assert!(cache.get("b").is_some());
    cache.put("c".into(), entry, 20);
    assert!(cache.get("a").is_none());
    assert!(cache.get("b").is_some());
    cache.rows.get_mut("b").unwrap().0 -= LIFETIME;
    assert!(cache.get("b").is_none());
    assert_eq!(cache.bytes, 10);
}
