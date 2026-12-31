//! Keep capacity for alarms, revocation and the independent delivery queue.
#[cfg(target_arch = "wasm32")]
use worker::wasm_bindgen::prelude::*;
#[cfg_attr(target_arch = "wasm32", wasm_bindgen)]
pub fn sample_interval(day_samples: u32, at: u32, desired: u32, hosts: u32, limit: u32) -> u32 {
    let allowance = (limit.saturating_mul(60) / 100) / hosts.max(1);
    let remaining = allowance.saturating_sub(day_samples);
    let seconds = 86400 - at % 86400;
    let paced = seconds.div_ceil(remaining.max(1)).clamp(1, 90);
    // A short viewing session can spend a burst. After that protect the remaining idle day.
    let heartbeat = 86400_u32.div_ceil(allowance.max(1)).max(60);
    if heartbeat > 60 {
        return desired.max(heartbeat);
    }
    if remaining > seconds.div_ceil(heartbeat) + 30 {
        desired
    } else {
        desired.max(paced.max(heartbeat))
    }
}
#[cfg_attr(target_arch = "wasm32", wasm_bindgen)]
pub fn metric_step(step: u32, hosts: u32, budget: u32) -> u32 {
    // One host frame per bucket. Count a row + compound index for insert and expiry.
    [
        60, 72, 75, 80, 90, 100, 120, 144, 150, 180, 200, 225, 240, 300, 360, 400, 450, 600, 720,
        900, 1200, 1800, 3600,
    ]
    .into_iter()
    .find(|s| {
        *s >= step && 86400_u64 * u64::from(hosts) * 4 / u64::from(*s) <= u64::from(budget) * 8 / 10
    })
    .unwrap_or(3600)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn admission() {
        assert_eq!(sample_interval(0, 1, 2, 30, 100000), 2);
        assert!(sample_interval(1900, 3600, 2, 30, 100000) > 60);
        assert_eq!(sample_interval(0, 60000, 2, 100, 100000), 144);
        assert_eq!(metric_step(300, 30, 100000), 300);
        assert_eq!(metric_step(60, 30, 100000), 144);
    }
}

#[cfg_attr(target_arch = "wasm32", wasm_bindgen)]
pub fn bucket(seconds: u32, step: u32) -> u32 {
    seconds / step.max(1) * step.max(1)
}

#[test]
fn bucket_boundary() {
    assert_eq!(bucket(599, 300), 300);
}
