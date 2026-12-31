pub fn token() -> String {
    format!(
        "{}{}",
        uuid::Uuid::new_v4().simple(),
        uuid::Uuid::new_v4().simple()
    )
}
pub fn setting(k: &str, default: i64) -> i64 {
    std::env::var(k)
        .ok()
        .and_then(|n| n.parse().ok())
        .filter(|n| *n > 0 && *n <= i32::MAX as i64)
        .unwrap_or(default)
}

pub fn display_enabled() -> bool {
    std::env::var("DISPLAY_BIND").is_ok_and(|v| !v.is_empty())
}

pub fn commerce_enabled() -> bool {
    std::env::var("COMMERCE_ENABLED").as_deref() == Ok("1")
}
