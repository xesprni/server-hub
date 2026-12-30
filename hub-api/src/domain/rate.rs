//! Bounded token buckets; no user-controlled identity keys are stored before authentication.
use std::{
    collections::{HashMap, VecDeque},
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
    order: VecDeque<String>,
}
impl Table {
    fn take(&mut self, key: &str, rate: f64, at: Instant, limit: usize) -> bool {
        if !self.entries.contains_key(key) {
            while self.entries.len() >= limit {
                if let Some(old) = self.order.pop_front() {
                    self.entries.remove(&old);
                } else {
                    return false;
                }
            }
            self.order.push_back(key.to_owned());
            self.entries.insert(
                key.to_owned(),
                Bucket {
                    tokens: 2. * rate,
                    last: at,
                },
            );
        }
        let Some(b) = self.entries.get_mut(key) else {
            return false;
        };
        let elapsed = at
            .saturating_duration_since(b.last)
            .min(Duration::from_secs(60));
        b.tokens = (b.tokens + elapsed.as_secs_f64() * rate).min(rate * 2.);
        b.last = at;
        if b.tokens < 1. {
            return false;
        }
        b.tokens -= 1.;
        true
    }
}
pub struct Budget {
    table: Mutex<Table>,
    rate: f64,
    limit: usize,
}
impl Budget {
    pub fn new(rate: i64, limit: usize) -> Self {
        Self {
            rate: rate.max(1) as f64,
            limit: limit.max(1),
            table: Mutex::default(),
        }
    }
    pub fn take(&self, key: &str) -> bool {
        self.table
            .lock()
            .is_ok_and(|mut t| t.take(key, self.rate, Instant::now(), self.limit))
    }
    #[cfg(test)]
    pub fn size(&self) -> usize {
        self.table.lock().unwrap().entries.len()
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn refill_and_bound() {
        let mut table = Table::default();
        let at = Instant::now();
        assert!(table.take("ip", 1., at, 3));
        assert!(table.take("ip", 1., at, 3));
        assert!(!table.take("ip", 1., at, 3));
        assert!(table.take("ip", 1., at + Duration::from_secs(1), 3));
        for i in 0..100 {
            assert!(table.take(&i.to_string(), 1., at, 3))
        }
        assert_eq!(table.entries.len(), 3);
        assert_eq!(table.order.len(), 3)
    }
}
