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
            && meta.uid() == tokio::fs::metadata(state).await?.uid(),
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
    fetch(client, state, mapping, url, |u| u).await
}
async fn fetch(
    client: &Client,
    state: &Path,
    mapping: &V,
    url: &str,
    transport: impl Fn(Url) -> Url,
) -> Result<reqwest::Response> {
    let github = mapping["githubAsset"] == true;
    let url = Url::parse(url)?;
    if github {
        ensure!(asset(&url), "invalid GitHub asset URL");
    }
    let mut builder = client.get(transport(url));
    if github {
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
        let response = client
            .get(transport(target))
            .send()
            .await
            .map_err(|_| anyhow::anyhow!("asset unavailable"))?;
        ensure!(!response.status().is_redirection(), "too many redirects");
        return Ok(response);
    }
    ensure!(
        !response.status().is_redirection(),
        "redirect not permitted"
    );
    Ok(response)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[tokio::test]
    async fn redirect_is_one_hop_and_credentials_stay_at_origin() {
        use std::os::unix::fs::PermissionsExt;
        use tokio::{
            io::{AsyncReadExt, AsyncWriteExt},
            net::TcpListener,
        };
        let state = env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        fs::create_dir(&state).unwrap();
        let path = state.join("github.token");
        fs::write(&path, uuid::Uuid::new_v4().to_string()).unwrap();
        fs::set_permissions(&path, fs::Permissions::from_mode(0o644)).unwrap();
        assert!(secret(&state).await.is_err());
        fs::set_permissions(&path, fs::Permissions::from_mode(0o600)).unwrap();
        let mapping = json!({"private":true,"githubAsset":true});
        let api = "https://api.github.com/repos/lab/test/releases/assets/1";
        let client = Client::builder()
            .no_proxy()
            .redirect(reqwest::redirect::Policy::none())
            .timeout(Duration::from_secs(3))
            .build()
            .unwrap();
        for (location, second) in [
            ("https://release-assets.githubusercontent.com/object", 200),
            ("https://release-assets.githubusercontent.com/object", 302),
            ("https://objects.githubusercontent.com/other", 0),
            (
                "https://release-assets.githubusercontent.com.evil.invalid/item",
                0,
            ),
            ("http://127.0.0.1/other", 0),
        ] {
            let a = TcpListener::bind("127.0.0.1:0").await.unwrap();
            let b = TcpListener::bind("127.0.0.1:0").await.unwrap();
            let first = a.local_addr().unwrap();
            let next = b.local_addr().unwrap();
            let server = tokio::spawn(async move {
                for (n, bind) in [a, b].into_iter().enumerate() {
                    if n == 1 && second == 0 {
                        break;
                    }
                    let (mut stream, _) = bind.accept().await.unwrap();
                    let mut bytes = Vec::new();
                    while !bytes.ends_with(b"\r\n\r\n") {
                        bytes.push(stream.read_u8().await.unwrap());
                        assert!(bytes.len() < 8192)
                    }
                    let fields = String::from_utf8(bytes).unwrap().to_ascii_lowercase();
                    assert_eq!(fields.contains("authorization: bearer "), n == 0);
                    assert_eq!(fields.contains("application/octet-stream"), n == 0);
                    assert!(!fields.contains("cookie:"));
                    let code = if n == 0 { 302 } else { second };
                    stream.write_all(format!("HTTP/1.1 {code} OK\r\nLocation: {location}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").as_bytes()).await.unwrap();
                }
            });
            let reply = fetch(&client, &state, &mapping, api, |url| {
                let addr = if url.host_str() == Some("api.github.com") {
                    first
                } else {
                    next
                };
                Url::parse(&format!("http://{addr}/test")).unwrap()
            })
            .await;
            assert_eq!(reply.is_ok(), second == 200);
            tokio::time::timeout(Duration::from_secs(4), server)
                .await
                .unwrap()
                .unwrap();
        }
        fs::hard_link(&path, state.join("alias")).unwrap();
        assert!(secret(&state).await.is_err());
    }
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
