//! Only allowlisted upstream origins can be contacted. No user headers, cookies, redirects or proxies.
mod archive;
pub(super) mod rate;
pub(super) mod routeviews;
use super::domain::{Origin, Snapshot, is_sha};
use crate::domain::*;
use std::{
    net::{Ipv4Addr, SocketAddr},
    time::Duration,
};

const API: &str = "api.github.com";
const RV: &str = "api.routeviews.org";
const RAW: &str = "raw.githubusercontent.com";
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
async fn client(host: &'static str, path: &str) -> Result<reqwest::Client> {
    ensure(matches!(host, API | CODE | RAW | RV), BAD)?;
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
    reqwest::Client::builder()
        .no_proxy()
        .https_only(true)
        .user_agent(concat!("server-hub/", env!("CARGO_PKG_VERSION")))
        .resolve_to_addrs(host, &addrs)
        .redirect(reqwest::redirect::Policy::none())
        .connect_timeout(Duration::from_secs(12))
        .timeout(Duration::from_secs(240))
        .build()
        .map_err(|_| DOWN)
}
async fn get(host: &'static str, path: String, limit: usize) -> Result<Vec<u8>> {
    ensure(matches!(host, API | CODE | RAW), BAD)?;
    ensure(rate::github_deadline() == 0, rate::LIMITED)?;
    let r = client(host, &path)
        .await?
        .get(format!("https://{host}/{path}"))
        .send()
        .await
        .map_err(|_| DOWN)?;
    rate::check(&r)?;
    read(r, limit).await
}
async fn read(mut r: reqwest::Response, limit: usize) -> Result<Vec<u8>> {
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
pub(super) fn allowed(origin: &Origin) -> Result<()> {
    ensure(super::rights::can_fetch(origin, false), DENY)?;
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
    Ok(())
}
pub(super) async fn fetch(origin: Origin, active: String) -> Result<Option<Snapshot>> {
    allowed(&origin)?;
    ensure(!origin.observed(), BAD)?;
    let selected = super::rights::selected(&origin);
    let repo = &origin.repo;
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
            #[cfg(debug_assertions)]
            if let Some(wait) = info["retryAfter"].as_u64() {
                rate::fixture(wait)?;
            }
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
    let license = if is_sha(&origin.reference)
        && shared::routing::registry::notice(repo, &origin.path).is_some()
    {
        // For registered pins the curated declaration is more specific than
        // GitHub's repository-wide badge. No license detection is claimed.
        "NOASSERTION".to_owned()
    } else {
        let info = api(repo, "", 512 << 10).await?;
        ensure(
            info["private"] == false
                && info["full_name"]
                    .as_str()
                    .is_some_and(|s| s.eq_ignore_ascii_case(repo)),
            BAD,
        )?;
        info["license"]["spdx_id"]
            .as_str()
            .unwrap_or("NOASSERTION")
            .to_owned()
    };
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
    ensure(
        !is_sha(&origin.reference) || commit == origin.reference,
        BAD,
    )?;
    let mut version = origin.version(&commit);
    if let Some(paths) = &selected {
        version = hash(json!([version, paths]).to_string())
    }
    if version == active {
        return Ok(None);
    }
    if origin.single() {
        return single(origin, commit, tree, license).await.map(Some);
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
    if let Some(paths) = selected {
        ensure(
            !paths.is_empty() && index["sha"] == tree && index["truncated"] == false,
            DENY,
        )?;
        let files = index["tree"].as_array().ok_or(BAD)?;
        let mut raw = std::collections::BTreeMap::new();
        let mut total = 0;
        for path in paths {
            let row = files.iter().find(|v| v["path"] == path).ok_or(MISSING)?;
            ensure(
                row["type"] == "blob" && row["mode"] == "100644" && origin.accepts(&path),
                BAD,
            )?;
            let url = format!("{repo}/{commit}/{}/{path}", origin.path);
            let size = row["size"].as_u64().ok_or(BAD)?;
            ensure(size <= super::domain::MAX_FILE as u64, BAD)?;
            total += size;
            ensure(total <= super::domain::MAX_TOTAL as u64, BAD)?;
            let bytes = get(RAW, url, size as usize).await?;
            raw.insert(path, verify(bytes, size, row["sha"].as_str().ok_or(BAD)?)?);
        }
        return tokio::task::spawn_blocking(move || {
            let mut snapshot = super::domain::validate(&origin, commit, tree, license, raw)?;
            snapshot.sha = version;
            snapshot.summary["verifiedFiles"] = json!(snapshot.files.len());
            snapshot.summary["selectedOnly"] = json!(true);
            Ok(Some(snapshot))
        })
        .await
        .map_err(|_| DOWN)?;
    }
    let bytes = get(CODE, format!("{repo}/tar.gz/{commit}"), 96 << 20).await?;
    tokio::task::spawn_blocking(move || {
        archive::decode(origin, commit, tree, license, index, bytes).map(Some)
    })
    .await
    .map_err(|_| DOWN)?
}

// Resolve one file at a fixed commit without pulling an entire unrelated
// archive. Verify the bytes against the Git blob object before parsing.
async fn single(origin: Origin, commit: String, tree: String, license: String) -> Result<Snapshot> {
    use base64::{Engine, engine::general_purpose::STANDARD};
    let repo = &origin.repo;
    let item = api(
        repo,
        &format!("/contents/{}?ref={commit}", origin.path),
        2 << 20,
    )
    .await?;
    let sha = item["sha"].as_str().filter(|v| is_sha(v)).ok_or(BAD)?;
    let size = item["size"].as_u64().ok_or(BAD)?;
    ensure(
        item["type"] == "file"
            && item["path"] == origin.path
            && size <= super::domain::MAX_FILE as u64,
        BAD,
    )?;
    let blob = if item["encoding"] == "base64" {
        &item
    } else {
        &api(repo, &format!("/git/blobs/{sha}"), 18 << 20).await?
    };
    ensure(blob["encoding"] == "base64" && blob["sha"] == sha, BAD)?;
    let bytes = STANDARD
        .decode(
            blob["content"]
                .as_str()
                .ok_or(BAD)?
                .split_whitespace()
                .collect::<String>(),
        )
        .map_err(|_| BAD)?;
    let body = verify(bytes, size, sha)?;
    tokio::task::spawn_blocking(move || {
        let raw = std::collections::BTreeMap::from([(origin.path.clone(), body)]);
        let mut snapshot = super::domain::validate(&origin, commit, tree, license, raw)?;
        snapshot.summary["verifiedFiles"] = V::from(1);
        Ok(snapshot)
    })
    .await
    .map_err(|_| DOWN)?
}

fn verify(bytes: Vec<u8>, size: u64, sha: &str) -> Result<String> {
    use sha1::{Digest, Sha1};
    let digest = Sha1::new()
        .chain_update(format!("blob {size}\0"))
        .chain_update(&bytes)
        .finalize();
    ensure(
        bytes.len() == size as usize && format!("{digest:x}") == sha,
        BAD,
    )?;
    let body = String::from_utf8(bytes).map_err(|_| BAD)?;
    ensure(!body.contains('\0'), BAD)?;
    Ok(body)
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
