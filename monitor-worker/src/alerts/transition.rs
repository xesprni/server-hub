#[cfg(target_arch = "wasm32")]
use worker::wasm_bindgen::prelude::*;
#[cfg_attr(target_arch = "wasm32", wasm_bindgen)]
pub fn severity(failing: u32) -> u32 {
    failing.min(2)
}

// Low 16 bits: failed observations. Independent latch at bit 16.
// An absent observation never recovers a target. Rule edits don't rewrite history.
#[cfg_attr(target_arch = "wasm32", wasm_bindgen)]
pub fn transition(old: u32, active: bool, observation: i32, threshold: u32) -> u32 {
    let count = match observation {
        1 => 0,
        0 => old.saturating_add(1),
        _ => old,
    }
    .min(65535);
    let next = match observation {
        1 => false,
        0 => active || count >= threshold.max(1),
        _ => active,
    };
    count | ((next as u32) << 16)
}
#[cfg_attr(target_arch = "wasm32", wasm_bindgen)]
pub fn classify(kind: u32, ok: bool, level: u32, points: u32) -> String {
    match (kind, ok, level, points) {
        (_, true, _, _) => "recovered",
        (1, _, _, _) => "offline",
        (2, _, _, _) => "resource",
        (3, _, _, _) => "service",
        (4, _, _, _) => "interrupted",
        (_, _, 2, _) => "multi",
        (_, _, _, 1) => "single",
        _ => "regional",
    }
    .into()
}
#[cfg_attr(target_arch = "wasm32", wasm_bindgen)]
pub fn observation(value: f64, maximum: f64, valid: bool, success: bool) -> i32 {
    if !valid {
        -1
    } else if !success || !value.is_finite() || value > maximum {
        0
    } else {
        1
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn threshold_changes() {
        assert_eq!(transition(4, false, 0, 3), 65541);
        assert_eq!(transition(4, true, -1, 10), 65540);
        assert_eq!(transition(3, true, 1, 3), 0);
    }
    #[test]
    fn kinds() {
        assert_eq!(classify(2, false, 1, 1), "resource");
        assert_eq!(classify(4, false, 0, 1), "interrupted");
        assert_eq!(classify(0, false, 2, 2), "multi");
        assert_eq!(observation(f64::NAN, 10., true, false), 0);
    }
}
