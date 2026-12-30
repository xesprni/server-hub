//! Pure transition functions shared by native tests and the Worker WASM runtime.
// -1 is an unknown sample. Only a positive observation can recover an incident.
#[unsafe(no_mangle)]
pub extern "C" fn consecutive(previous: u32, observation: i32, threshold: u32) -> u32 {
    match observation {
        1 => 0,
        0 => previous.saturating_add(1).min(threshold),
        _ => previous,
    }
}
#[unsafe(no_mangle)]
pub extern "C" fn severity(failing: u32) -> u32 {
    failing.min(2)
}
#[unsafe(no_mangle)]
pub extern "C" fn bucket(seconds: u32, step: u32) -> u32 {
    seconds / step.max(1) * step.max(1)
}
#[unsafe(no_mangle)]
pub extern "C" fn increment(previous: f64, current: f64) -> f64 {
    if previous < 0. || current < 0. {
        0.
    } else if current >= previous {
        current - previous
    } else {
        current
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn regions() {
        let mut n = 0;
        for _ in 0..3 {
            n = consecutive(n, 0, 3)
        }
        assert_eq!(n, 3);
        assert_eq!(consecutive(n, -1, 3), 3);
        assert_eq!(consecutive(n, 1, 3), 0);
        assert_eq!(severity(1), 1);
        assert_eq!(severity(3), 2)
    }
    #[test]
    fn rollover() {
        assert_eq!(bucket(599, 300), 300);
        assert_eq!(increment(100., 6.), 6.);
        assert_eq!(increment(-1., 6.), 0.)
    }
}
