use super::*;
pub(super) async fn get_config(
    State(hub): State<Hub>,
    Path(secret): Path<String>,
    Query(q): Query<Params>,
    h: HeaderMap,
) -> Result<Response> {
    let record = hub
        .download(hash(secret), q.get("group").map(String::as_str))
        .await?;
    let ua = h
        .get("user-agent")
        .and_then(|s| s.to_str().ok())
        .unwrap_or("");
    let fmt = q
        .get("format")
        .map(|s| s.to_lowercase())
        .unwrap_or_else(|| formats::detect(ua).into());
    let rendered = formats::render(
        &fmt,
        &record.nodes,
        &record.credential,
        record.up.saturating_add(record.down),
        record.quota,
    )?;
    let meta = format!(
        "upload={}; download={}; total={}; expire={}",
        record.up, record.down, record.quota, record.expires
    );
    Ok((
        [
            ("subscription-userinfo", meta),
            ("etag", format!("\"{}\"", hash(&rendered))),
        ],
        rendered,
    )
        .into_response())
}
