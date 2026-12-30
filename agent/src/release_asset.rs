//! Optional private GitHub asset mapping. Local policy, a fixed API origin and one constrained redirect.
use super::*;
use reqwest::{Url, header};
fn safe(url: &Url, host: &str) -> bool {
    url.scheme() == "https"
        && url.host_str() == Some(host)
        && url.port().is_none()
        && url.username().is_empty()
        && url.password().is_none()
        && url.fragment().is_none()
}
fn asset(url: &Url) -> bool {
    safe(url, "api.github.com")
        && url.query().is_none()
        && matches!(url.path().split('/').collect::<Vec<_>>().as_slice(),
 ["","repos",owner,repo,"releases","assets",id] if shared::id(owner)&&shared::id(repo)&&id.parse::<u64>().is_ok_and(|n|n>0))
}
async fn secret(state: &Path) -> Result<String> {
    use std::os::unix::fs::MetadataExt;
    use tokio::io::AsyncReadExt;
    let file = tokio::fs::OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_CLOEXEC | libc::O_NOFOLLOW | libc::O_NONBLOCK)
        .open(state.join("github.token"))
        .await
        .context("asset identity missing")?;
    let meta = file.metadata().await?;
    ensure!(
        meta.is_file()
            && meta.mode() & 0o077 == 0
            && meta.nlink() == 1
            && meta.uid() == state.metadata()?.uid(),
        "unsafe asset identity"
    );
    let mut value = String::new();
    file.take(513).read_to_string(&mut value).await?;
    ensure!(
        value.len() <= 512
            && value.trim().len() >= 16
            && !value.trim().contains(char::is_whitespace),
        "invalid asset identity"
    );
    Ok(value.trim().into())
}
pub async fn download(
    client: &Client,
    state: &Path,
    mapping: &V,
    url: &str,
) -> Result<reqwest::Response> {
    let github = mapping["githubAsset"] == true;
    let mut builder = client.get(url);
    if github {
        ensure!(asset(&Url::parse(url)?), "invalid GitHub asset URL");
        builder = builder
            .header(header::ACCEPT, "application/octet-stream")
            .header(header::USER_AGENT, "server-hub-agent");
        if mapping["private"] == true {
            builder = builder.bearer_auth(secret(state).await?)
        }
    }
    let response = builder
        .send()
        .await
        .map_err(|_| anyhow::anyhow!("asset unavailable"))?;
    if github && response.status() == reqwest::StatusCode::FOUND {
        let target = response
            .headers()
            .get(header::LOCATION)
            .and_then(|v| v.to_str().ok())
            .and_then(|s| Url::parse(s).ok())
            .context("invalid redirect")?;
        ensure!(
            safe(&target, "release-assets.githubusercontent.com"),
            "untrusted asset redirect"
        );
        // Rebuild the request. No credentials, cookies or API headers cross origins.
        return client
            .get(target)
            .send()
            .await
            .map_err(|_| anyhow::anyhow!("asset unavailable"));
    }
    Ok(response)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn api_scope() {
        assert!(asset(
            &Url::parse("https://api.github.com/repos/acme/demo/releases/assets/52").unwrap()
        ));
        for url in [
            "https://api.github.com/repos/acme/demo/issues/52",
            "https://api.github.com.evil.invalid/repos/acme/demo/releases/assets/52",
            "https://api.github.com:444/repos/acme/demo/releases/assets/52",
        ] {
            assert!(!asset(&Url::parse(url).unwrap()))
        }
        assert!(!safe(
            &Url::parse("https://other.invalid/object").unwrap(),
            "release-assets.githubusercontent.com"
        ))
    }
}
