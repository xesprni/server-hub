pub fn allowed_length(advertised: Option<&str>, actual: usize) -> bool {
    actual <= 65536
        && advertised.is_none_or(|v| {
            !v.is_empty()
                && v.bytes().all(|c| c.is_ascii_digit())
                && v.parse::<usize>() == Ok(actual)
        })
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn body_budget() {
        for s in ["-1", "NaN", "1e3", "+2", "9x", ""] {
            assert!(!allowed_length(Some(s), 2))
        }
        assert!(allowed_length(None, 65536));
        assert!(!allowed_length(None, 65537));
        assert!(!allowed_length(Some("10"), 9));
    }
}
pub fn length_status(length: Option<&str>) -> u16 {
    match length {
        None => 200,
        Some(v) if v.is_empty() || !v.bytes().all(|n| n.is_ascii_digit()) => 400,
        Some(v) if v.parse::<usize>().map_or(true, |n| n > 65536) => 413,
        _ => 200,
    }
}
#[cfg(test)]
mod lengths {
    #[test]
    fn codes() {
        assert_eq!(super::length_status(Some("-1")), 400);
        assert_eq!(super::length_status(Some("65537")), 413);
        assert_eq!(super::length_status(None), 200);
    }
}
