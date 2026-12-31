use super::*;
use driver::{run, status};
use tokio::time::{Instant, timeout};
mod artifacts;
mod lifecycle;
mod release_asset;
mod upgrade;
pub(crate) use upgrade::upgrade;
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
        return Ok(json!(lifecycle::lifecycle(s, &t.op).await?));
    }
    if t.op == "verify_control" {
        return lifecycle::observe(s, t).await;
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
            t.deadline > shared::now() && t.args["binding"] == policy::binding(s).await?,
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
        t.args["binding"] == policy::binding(s).await?,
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
