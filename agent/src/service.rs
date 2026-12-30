use super::*;
use crate::lifecycle::lifecycle;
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
    let mut out = child.stdout.take().context("adapter output")?;
    timeout(Duration::from_secs(limit), async {
        let mut data = vec![];
        let tail = args.contains(&"logs") || program == "journalctl";
        let cap = if matches!(
            args.first().copied(),
            Some("list" | "list-units" | "ps" | "compose")
        ) || matches!(program, "netstat" | "ss" | "ioreg")
        {
            1_048_576
        } else {
            65536
        };
        let mut buffer = [0u8; 8192];
        loop {
            let n = out.read(&mut buffer).await?;
            if n == 0 {
                break;
            }
            data.extend_from_slice(&buffer[..n]);
            if data.len() > cap {
                ensure!(tail, "adapter output too large");
                data.drain(..data.len() - cap);
            }
        }
        ensure!(child.wait().await?.success(), "adapter check failed");
        Ok(String::from_utf8_lossy(&data).trim().to_string())
    })
    .await
    .context("adapter timeout")?
}
pub(super) async fn status(s: &V) -> Result<String> {
    run(field(s, "driver")?, &["status"], 6).await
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
    if t.op == "verify_control" {
        return crate::lifecycle::observe(s, t).await;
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
            t.deadline > shared::now() && t.args["binding"] == artifacts::binding(s).await?,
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
    ensure!(
        t.args["binding"] == artifacts::binding(s).await?,
        "binding drift"
    );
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
    artifacts::verified(Path::new(path), digest).await?;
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
