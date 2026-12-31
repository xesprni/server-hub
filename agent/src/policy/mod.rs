mod binding;
use super::*;
pub(crate) use binding::binding;
pub(crate) fn field<'a>(v: &'a V, k: &str) -> Result<&'a str> {
    v[k].as_str().context("required field")
}
pub(crate) fn seconds(v: &V, k: &str, default: u64) -> Duration {
    Duration::from_secs(v[k].as_u64().unwrap_or(default).clamp(1, 3600))
}

pub(crate) fn endpoint(s: &str) -> Result<()> {
    let url = reqwest::Url::parse(s)?;
    ensure!(
        url.scheme() == "https"
            || (url.scheme() == "http"
                && matches!(url.host_str(), Some("127.0.0.1" | "localhost" | "[::1]"))),
        "TLS required"
    );
    Ok(())
}

pub fn read(path: &Path) -> Result<(V, PathBuf, Vec<String>)> {
    let config: V = serde_json::from_slice(&fs::read(path)?)?;
    let state = PathBuf::from(field(&config, "state")?);
    ensure!(state.is_absolute(), "use absolute state directory");
    use std::os::unix::fs::DirBuilderExt;
    fs::DirBuilder::new()
        .mode(0o700)
        .recursive(true)
        .create(&state)?;
    ensure!(
        !state.symlink_metadata()?.file_type().is_symlink(),
        "unsafe state"
    );
    ensure!(
        state.metadata()?.permissions().mode() & 0o077 == 0,
        "private state directory required"
    );
    let state = state.canonicalize()?;
    let caps: Vec<String> = serde_json::from_value(config["caps"].clone())?;
    let hub = field(&config, "hub")?;
    endpoint(hub)?;
    if let Some(m) = config["monitor"].as_str() {
        endpoint(m)?
    }
    let mut roots = vec![];
    if let Some(services) = config["services"].as_object() {
        for (name, s) in services {
            ensure!(id(name));
            if matches!(s["runtime"].as_str(), Some("systemd" | "quadlet")) {
                ensure!(
                    matches!(s["domain"].as_str(), None | Some("user" | "system")),
                    "unsupported systemd domain"
                );
            }
            if let Some(trees) = s.get("fileTrees") {
                let trees = trees.as_array().context("invalid directory permissions")?;
                ensure!(trees.len() <= 16, "too many directory grants");
                for tree in trees {
                    let extensions = tree["extensions"]
                        .as_array()
                        .context("file extensions required")?;
                    ensure!(
                        shared::files::relative_file(field(tree, "root")?)
                            && tree["depth"].as_u64().is_some_and(|n| (1..=8).contains(&n))
                            && !extensions.is_empty()
                            && extensions.len() <= 16
                            && extensions.iter().all(|e| e.as_str().is_some_and(id)),
                        "invalid directory grant"
                    );
                }
            }
            if let Some(root) = s["files"].as_str() {
                let p = PathBuf::from(root);
                ensure!(
                    p.is_absolute()
                        && p.canonicalize()? == p
                        && p.is_dir()
                        && !state.starts_with(&p)
                        && !p.starts_with(&state)
                        && !path.canonicalize()?.starts_with(&p)
                        && !roots
                            .iter()
                            .any(|r: &PathBuf| p.starts_with(r) || r.starts_with(&p))
                        && !services
                            .values()
                            .filter_map(|x| x["driver"].as_str())
                            .any(|d| Path::new(d)
                                .canonicalize()
                                .map_or(true, |driver| driver.starts_with(&p))),
                    "unsafe file root"
                );
                for service in services.values() {
                    for file in service["quadletFile"].as_str().into_iter().chain(
                        service["bindingFiles"]
                            .as_array()
                            .into_iter()
                            .flatten()
                            .filter_map(V::as_str),
                    ) {
                        let path = Path::new(file);
                        ensure!(
                            path.is_absolute()
                                && path.canonicalize().is_ok_and(|f| !f.starts_with(&p)),
                            "overlapping binding"
                        )
                    }
                }
                roots.push(p);
            }
        }
    }

    // Include every service, not just the one that grants file access.
    let assets = config["services"]
        .as_object()
        .into_iter()
        .flat_map(|s| s.values())
        .flat_map(|s| {
            s["artifacts"]
                .as_object()
                .into_iter()
                .flat_map(|a| a.values())
        })
        .filter_map(|a| a.get("file"));
    let upgrades = config["upgrades"]
        .as_object()
        .into_iter()
        .flat_map(|u| u.values());
    for entry in assets.chain(upgrades) {
        let path = Path::new(entry.as_str().context("invalid artifact mapping")?);
        let parent = path.parent().context("artifact parent missing")?;
        ensure!(
            path.is_absolute()
                && parent.canonicalize()? == parent
                && path.file_name().is_some()
                && !roots.iter().any(|root| path.starts_with(root)),
            "unsafe artifact mapping"
        );
        match path.symlink_metadata() {
            Ok(meta) => {
                use std::os::unix::fs::MetadataExt;
                ensure!(meta.is_file() && meta.nlink() == 1, "aliased artifact");
            }
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
            Err(e) => return Err(e.into()),
        }
    }
    Ok((config, state, caps))
}
pub async fn authorize<'a>(agent: &'a Agent, t: &Task, policy: &[String]) -> Result<&'a V> {
    for caps in [agent.caps.as_slice(), policy] {
        if t.op == "verify_write" {
            ensure!(
                caps.iter().any(|p| p == "read"),
                "inspection needs read permission"
            );
        }
        t.check(caps).map_err(anyhow::Error::msg)?
    }
    let s = &agent.config["services"][&t.service];
    if t.adopted {
        ensure!(
            s.is_object() && t.args["binding"] == binding(s).await?,
            "local binding changed"
        )
    }

    Ok(s)
}
