use super::*;
pub enum Sampling {
    Data(V),
    Limited(Duration),
}
fn retry_after(raw: Option<&str>) -> Duration {
    let delay = raw.and_then(|s| {
        s.parse::<u64>().ok().map(Duration::from_secs).or_else(|| {
            httpdate::parse_http_date(s).ok().map(|d| {
                d.duration_since(std::time::SystemTime::now())
                    .unwrap_or_default()
            })
        })
    });
    delay
        .unwrap_or(Duration::from_secs(60))
        .clamp(Duration::from_secs(1), Duration::from_secs(86400))
}
pub async fn sample(client: &Client, url: &str, key: &str, payload: &V) -> Result<Sampling> {
    let response = client
        .post(url)
        .bearer_auth(key)
        .json(payload)
        .send()
        .await?;
    if response.status().as_u16() == 429 {
        return Ok(Sampling::Limited(retry_after(
            response
                .headers()
                .get("retry-after")
                .and_then(|s| s.to_str().ok()),
        )));
    }
    Ok(Sampling::Data(response.error_for_status()?.json().await?))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn bounded_throttle() {
        for (input, n) in [
            (None, 60),
            (Some("bad"), 60),
            (Some("0"), 1),
            (Some("130"), 130),
            (Some("9999999"), 86400),
        ] {
            assert_eq!(retry_after(input), Duration::from_secs(n))
        }
        let date = httpdate::fmt_http_date(std::time::SystemTime::now() + Duration::from_secs(40));
        assert!((37..=40).contains(&retry_after(Some(&date)).as_secs()));
    }
}
