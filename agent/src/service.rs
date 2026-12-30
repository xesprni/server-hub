use super::*;
use std::process::Stdio;
use tokio::{
    io::AsyncReadExt,
    process::Command,
    time::{Instant, timeout},
};
pub async fn run(program: &str, args: &[&str], limit: u64) -> Result<String> {
    let mut child = Command::new(program)
        .args(args)
        .env_remove("ENROLLMENT")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .kill_on_drop(true)
        .spawn()
        .context("adapter unavailable")?;
    let out = child.stdout.take().context("adapter output")?;
    timeout(Duration::from_secs(limit), async {
        let mut data = vec![];
        out.take(65537).read_to_end(&mut data).await?;
        ensure!(data.len() <= 65536, "adapter output too large");
        ensure!(child.wait().await?.success(), "adapter check failed");
        Ok(String::from_utf8_lossy(&data).trim().to_string())
    })
    .await
    .context("adapter timeout")?
}
async fn scan(runtime: &str) -> Result<String> {
    match runtime {
        "docker" | "podman" => run(runtime, &["ps","-a","--format",r#"{{.Names}}|{{.Label "com.docker.compose.project"}}|{{.Label "com.docker.compose.service"}}|{{.Label "PODMAN_SYSTEMD_UNIT"}}|{{.Status}}|{{.Image}}"#],5).await,
        "systemd" => {
            run(
                "systemctl",
                &["list-units", "--type=service", "--no-pager", "--no-legend"],
                5,
            )
            .await
        }
        "launchd" => run("launchctl", &["list"], 5).await,
        "compose" => run("docker", &["compose", "ls", "--format", "json"], 5).await,
        _ => anyhow::bail!("unsupported runtime"),
    }
}
pub async fn discover(config: &V) -> Result<V> {
    let mut engines = json!({});
    let mut instances = vec![];
    for rt in config["engines"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(V::as_str)
    {
        match scan(rt).await {
            Ok(output) => {
                engines[rt] = json!("ready");
                if rt == "compose" {
                    if let Ok(list) = serde_json::from_str::<Vec<V>>(&output) {
                        for item in list {
                            if let Some(name) = item["Name"].as_str().filter(|s| id(s)) {
                                instances.push(json!({"id":name,"source":rt,"status":item["Status"],"ready":false}))
                            }
                        }
                    }
                    continue;
                }
                for line in output.lines().take(160) {
                    if matches!(rt, "docker" | "podman") {
                        if let Some(c) = inventory::record(rt, line) {
                            instances.push(c);
                        }
                        continue;
                    }
                    let name = if rt == "launchd" {
                        line.split_whitespace().nth(2)
                    } else {
                        line.split_whitespace().next()
                    };
                    if let Some(name) = name.filter(|n| id(n) && *n != "Label") {
                        if let Some(link) = instances.iter_mut().find(|x| x["unit"] == name) {
                            link["manager"] = json!(rt);
                        } else {
                            instances.push(json!({"id":name,"source":rt,"status":line.chars().take(180).collect::<String>(),"ready":false}))
                        }
                    }
                }
            }
            Err(e) => engines[rt] = json!(e.to_string()),
        }
    }
    if let Some(services) = config["services"].as_object() {
        for (name, s) in services {
            let rt = field(s, "runtime")?;
            let engine_ready = rt == "local" || engines[rt] == "ready";
            let status = status(s).await.unwrap_or_default();
            let version = status.split_whitespace().next().unwrap_or("unknown");
            let ready = engine_ready && !status.is_empty() && id(version);
            let mut approved = json!({});
            if let Some(entries) = s["artifacts"].as_object() {
                for (sha, entry) in entries.iter().take(80) {
                    if shared::digest(sha) {
                        approved[sha] = entry["config"].clone();
                    }
                }
            }
            instances.retain(|i| i["id"] != *name);
            instances.push(json!({"id":name,"source":artifacts::binding(s)?,"approved":approved,"runtime":rt,"kind":s["kind"],"ready":ready,"version":version,"user":s["user"],"status":if status.is_empty(){"unknown"}else if version=="absent"{"absent"}else{"running"},"recoverable":s["recoverable"]==true&&s["driver"].is_string()&&!status.is_empty()}))
        }
    }
    Ok(json!({"engines":engines,"instances":instances}))
}
async fn status(s: &V) -> Result<String> {
    run(field(s, "driver")?, &["status"], 6).await
}
async fn lifecycle(s: &V, action: &str) -> Result<String> {
    let name = field(s, "name")?;
    ensure!(id(name));
    let rt = field(s, "runtime")?;
    match (rt, action) {
        ("docker" | "podman", "logs") => run(rt, &["logs", "--tail", "100", name], 10).await,
        ("docker" | "podman", _) => run(rt, &[action, name], 30).await,
        ("systemd", "logs") => {
            run("journalctl", &["--no-pager", "-n", "100", "-u", name], 10).await
        }
        ("systemd", _) => run("systemctl", &[action, name], 30).await,
        ("launchd", "start" | "stop") => run("launchctl", &[action, name], 30).await,
        _ => run(field(s, "driver")?, &[action], 30).await,
    }
}
async fn health(agent: &Agent, s: &V, expected: &str) -> Result<()> {
    ensure!(status(s).await? == expected, "version mismatch");
    if expected == "absent" {
        return Ok(());
    }
    if let Some(url) = s["http"].as_str() {
        ensure!(
            agent
                .client
                .get(url)
                .send()
                .await
                .context("health failed")?
                .status()
                .is_success(),
            "unhealthy"
        )
    }
    if let Some(tcp) = s["tcp"].as_str() {
        timeout(Duration::from_secs(3), tokio::net::TcpStream::connect(tcp)).await??;
    }
    Ok(())
}
pub async fn operate(agent: &Agent, s: &V, t: &Task) -> Result<V> {
    ensure!(s.is_object(), "local binding missing");
    if matches!(t.op.as_str(), "logs" | "start" | "stop" | "restart") {
        return Ok(json!(lifecycle(s, &t.op).await?));
    }
    if t.op == "release_check" {
        let actual = status(s).await?;
        ensure!(
            t.args["previous"] == actual || t.args["desired"] == actual,
            "unrecognized version"
        );
        return verify_health(agent, s, t, &actual).await;
    }
    let driver = field(s, "driver")?;
    let digest = field(&t.args["info"], "digest")?;
    let artifact = &s["artifacts"][digest];
    let config = field(&t.args["info"], "config")?;
    ensure!(
        artifact["config"] == config && s["kind"] == t.args["info"]["kind"],
        "artifact not approved locally"
    );
    let previous = field(&t.args, "previous")?;
    let rollback = t.op == "rollback";
    if t.args["requires_probe"] == true {
        ensure!(
            s["tcp"].is_string() || s["http"].is_string(),
            "node needs a local health endpoint"
        );
    }
    let expected = if rollback { previous } else { digest };
    if rollback {
        ensure!(
            id(previous) && digest.len() == 64 && digest.bytes().all(|c| c.is_ascii_hexdigit()),
            "invalid rollback"
        );
        ensure!(
            s["recoverable"] == true && t.args["exception"] != true,
            "manual recovery required"
        );
        run(driver, &["restore", digest, previous], 90).await?;
    } else {
        ensure!(
            id(config)
                && id(previous)
                && digest.len() == 64
                && digest.bytes().all(|c| c.is_ascii_hexdigit()),
            "invalid version"
        );
        artifacts::prepare(agent, artifact, digest).await?;
        ensure!(status(s).await? == previous, "state drift");
        run(driver, &["check", digest, previous, config], 30).await?;
        ensure!(
            t.deadline > shared::now() && t.args["binding"] == artifacts::binding(s)?,
            "preflight changed"
        );
        run(driver, &["apply", digest, previous, config], 90)
            .await
            .context("switch failed")?;
    }
    verify_health(agent, s, t, expected).await
}
async fn verify_health(agent: &Agent, s: &V, t: &Task, expected: &str) -> Result<V> {
    sleep(Duration::from_secs(
        t.args["grace"].as_u64().unwrap_or(1).min(60),
    ))
    .await;
    let until = Instant::now() + seconds(&t.args, "timeout", 15);
    loop {
        if health(agent, s, expected).await.is_ok() {
            return Ok(json!({"version":expected,"healthy":true}));
        }
        ensure!(Instant::now() < until, "health check failed");
        sleep(Duration::from_secs(1)).await
    }
}
// A committed journal marker predates the side effect. Never switch twice.
pub async fn reconcile(agent: &Agent, t: &Task, policy: &[String]) -> Result<V> {
    t.check(policy).map_err(anyhow::Error::msg)?;
    t.check(&agent.caps).map_err(anyhow::Error::msg)?;
    let s = &agent.config["services"][&t.service];
    ensure!(t.args["binding"] == artifacts::binding(s)?, "binding drift");
    let expected = if t.op == "rollback" {
        field(&t.args, "previous")?
    } else {
        field(&t.args["info"], "digest")?
    };
    ensure!(status(s).await? == expected, "ambiguous version");
    let mut data = verify_health(agent, s, t, expected).await?;
    data["reconciled"] = json!(true);
    Ok(data)
}
pub async fn upgrade(agent: &Agent, t: &Task) -> Result<V> {
    let digest = field(&t.args, "digest")?;
    let path = field(&agent.config["upgrades"], digest)?;
    ensure!(
        env::var_os("HUB_SUPERVISED").is_some(),
        "upgrade requires supervisor"
    );
    ensure!(
        Path::new(path).is_absolute() && !path.contains(['\r', '\n']),
        "invalid candidate path"
    );
    artifacts::verify(Path::new(path), digest)?;
    let version = run(path, &["--version"], 10).await?;
    ensure!(
        version == field(&t.args, "version")?,
        "upgrade version mismatch"
    );
    atomic(
        &agent.state.join("next-task"),
        t.id.to_string().as_bytes(),
        0o600,
    )?;
    atomic(&agent.state.join("next-digest"), digest.as_bytes(), 0o600)?;
    atomic(&agent.state.join("next"), path.as_bytes(), 0o600)?;
    Ok(json!({"staged":version}))
}
