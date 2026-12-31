//! Only these two HTTPS origins can be contacted. No user headers, cookies, redirects or proxies.
mod archive;
use super::domain::{Origin, Snapshot, is_sha};
use crate::domain::*;
use std::{
    net::{Ipv4Addr, SocketAddr},
    time::Duration,
};

const API: &str = "api.github.com";
const CODE: &str = "codeload.github.com";
fn public(ip: Ipv4Addr) -> bool {
    let [a, b, c, _] = ip.octets();
    !(ip.is_loopback()
        || ip.is_private()
        || ip.is_link_local()
        || ip.is_documentation()
        || a == 0
        || a >= 224
        || (a == 100 && (64..128).contains(&b))
        || (a == 192 && ((b == 0 && c == 0) || (b == 88 && c == 99)))
        || (a == 198 && matches!(b, 18 | 19)))
}
async fn get(host: &'static str, path: String, limit: usize) -> Result<Vec<u8>> {
    ensure(matches!(host, API | CODE), BAD)?;
    if std::env::var("ROUTING_TRACE").as_deref() == Ok("1") {
        eprintln!("routing GET {host}/{path}");
    }
    let addrs: Vec<SocketAddr> = tokio::net::lookup_host((host, 443))
        .await
        .map_err(|_| DOWN)?
        .filter(|addr| matches!(addr.ip(),std::net::IpAddr::V4(ip) if public(ip)))
        .take(8)
        .collect();
    ensure(!addrs.is_empty(), DOWN)?;
    let client = reqwest::Client::builder()
        .no_proxy()
        .https_only(true)
        .user_agent(concat!("server-hub/", env!("CARGO_PKG_VERSION")))
        .resolve_to_addrs(host, &addrs)
        .redirect(reqwest::redirect::Policy::none())
        .connect_timeout(Duration::from_secs(12))
        .timeout(Duration::from_secs(240))
        .build()
        .map_err(|_| DOWN)?;
    let mut r = client
        .get(format!("https://{host}/{path}"))
        .send()
        .await
        .map_err(|_| DOWN)?;
    ensure(
        r.status() == reqwest::StatusCode::OK
            && r.content_length().unwrap_or_default() <= limit as u64,
        DOWN,
    )?;
    let mut data = Vec::new();
    while let Some(block) = r.chunk().await.map_err(|_| DOWN)? {
        ensure(data.len() + block.len() <= limit, BAD)?;
        data.extend_from_slice(&block);
    }
    Ok(data)
}

async fn api(repo: &str, tail: &str, limit: usize) -> Result<V> {
    let body = get(API, format!("repos/{repo}{tail}"), limit).await?;
    serde_json::from_slice(&body).map_err(|_| BAD)
}
pub(super) async fn fetch(origin: Origin, active: String) -> Result<Option<Snapshot>> {
    let repo = &origin.repo;
    if let Ok(allow) = std::env::var("ROUTING_ALLOWED_REPOS")
        && !allow.trim().is_empty()
    {
        ensure(
            allow
                .split(',')
                .any(|s| s.trim().eq_ignore_ascii_case(repo)),
            DENY,
        )?;
    }
    #[cfg(feature = "lab")]
    if let Ok(dir) = std::env::var("ROUTING_LAB_SOURCE")
        && repo.starts_with("fixture/")
    {
        return tokio::task::spawn_blocking(move || {
            let root = std::path::PathBuf::from(dir).join(&origin.repo);
            let read = |name: &str, limit: u64| {
                let file = root.join(name);
                ensure(file.metadata().map_err(|_| DOWN)?.len() <= limit, BAD)?;
                std::fs::read(file).map_err(|_| DOWN)
            };
            let info: V = serde_json::from_slice(&read("commit.json", 4096)?).map_err(|_| BAD)?;
            let sha = info["sha"].as_str().ok_or(BAD)?.to_owned();
            let tree = info["tree"].as_str().ok_or(BAD)?.to_owned();
            ensure(is_sha(&sha) && is_sha(&tree), BAD)?;
            let index = serde_json::from_slice(&read("tree.json", 4 << 20)?).map_err(|_| BAD)?;
            archive::decode(
                origin,
                sha,
                tree,
                "Test fixture".into(),
                index,
                read("archive.gz", 16 << 20)?,
            )
            .map(Some)
        })
        .await
        .map_err(|_| DOWN)?;
    }
    let info = api(repo, "", 512 << 10).await?;
    ensure(
        info["private"] == false
            && info["full_name"]
                .as_str()
                .is_some_and(|s| s.eq_ignore_ascii_case(repo)),
        BAD,
    )?;
    let license = info["license"]["spdx_id"]
        .as_str()
        .unwrap_or("NOASSERTION")
        .to_owned();
    let commits = api(
        repo,
        &format!("/commits?per_page=1&sha={}", origin.reference),
        1 << 20,
    )
    .await?;
    let commit = commits[0]["sha"].as_str().ok_or(BAD)?.to_owned();
    let mut tree = commits[0]["commit"]["tree"]["sha"]
        .as_str()
        .ok_or(BAD)?
        .to_owned();
    ensure(is_sha(&commit) && is_sha(&tree), BAD)?;
    if origin.version(&commit) == active {
        return Ok(None);
    }
    for part in origin.path.split('/') {
        let parent = api(repo, &format!("/git/trees/{tree}"), 4 << 20).await?;
        ensure(parent["sha"] == tree && parent["truncated"] == false, BAD)?;
        let child = parent["tree"]
            .as_array()
            .ok_or(BAD)?
            .iter()
            .find(|v| v["path"] == part && v["type"] == "tree")
            .ok_or(BAD)?;
        tree = child["sha"]
            .as_str()
            .filter(|s| is_sha(s))
            .ok_or(BAD)?
            .to_owned();
    }
    let index = api(repo, &format!("/git/trees/{tree}?recursive=1"), 8 << 20).await?;
    let bytes = get(CODE, format!("{repo}/tar.gz/{commit}"), 96 << 20).await?;
    tokio::task::spawn_blocking(move || {
        archive::decode(origin, commit, tree, license, index, bytes).map(Some)
    })
    .await
    .map_err(|_| DOWN)?
}

#[test]
fn only_public_addresses() {
    for ip in [
        "0.1.2.3",
        "127.0.0.1",
        "10.1.2.3",
        "172.16.0.1",
        "192.168.1.1",
        "100.64.0.1",
        "169.254.169.254",
        "198.18.0.1",
        "224.0.0.1",
        "255.255.255.255",
    ] {
        assert!(!public(ip.parse().unwrap()));
    }
}
