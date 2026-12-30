use super::*;
use service::run;
pub(super) async fn lifecycle(s: &V, action: &str) -> Result<String> {
    let name = field(s, "name")?;
    ensure!(id(name));
    let rt = field(s, "runtime")?;
    match (rt, action) {
        ("docker" | "podman", "logs") => run(rt, &["logs", "--tail", "100", name], 10).await,
        ("docker" | "podman", _) => run(rt, &[action, name], 30).await,
        ("systemd", _) => {
            let logs = action == "logs";
            let mut args = if logs {
                vec!["--no-pager", "-n", "100", "-u", name]
            } else {
                vec![action, name]
            };
            if s["domain"] == "user" {
                args.insert(0, "--user");
            }
            run(
                if logs { "journalctl" } else { "systemctl" },
                &args,
                if logs { 10 } else { 30 },
            )
            .await
        }
        ("launchd", "start" | "restart" | "stop") => {
            let domain = s["domain"].as_str().unwrap_or("system");
            ensure!(
                domain == "system"
                    || domain.split_once('/').is_some_and(
                        |(a, b)| matches!(a, "gui" | "user") && b.parse::<u32>().is_ok()
                    ),
                "invalid launch domain"
            );
            let target = format!("{domain}/{name}");
            if action == "stop" {
                run("launchctl", &["kill", "SIGTERM", &target], 30).await
            } else {
                run("launchctl", &["kickstart", "-k", &target], 30).await
            }
        }
        _ => run(field(s, "driver")?, &[action], 30).await,
    }
}

async fn stable_state(s: &V) -> Result<&'static str> {
    let name = field(s, "name")?;
    ensure!(id(name));
    let state = match field(s, "runtime")? {
        "docker" | "podman" => {
            run(
                field(s, "runtime")?,
                &["inspect", "--format", "{{.State.Status}}", name],
                6,
            )
            .await?
        }
        "systemd" => {
            let mut args = vec!["show", "-p", "LoadState,ActiveState,Job", name];
            if s["domain"] == "user" {
                args.insert(0, "--user");
            }
            let detail = run("systemctl", &args, 6).await?;
            ensure!(
                detail.lines().any(|l| l == "LoadState=loaded")
                    && !detail
                        .lines()
                        .any(|l| l.starts_with("Job=") && l != "Job=" && l != "Job=0"),
                "unit transition"
            );
            detail
                .lines()
                .find_map(|l| l.strip_prefix("ActiveState="))
                .context("missing unit state")?
                .to_owned()
        }
        "launchd" => {
            let target = format!("{}/{name}", s["domain"].as_str().unwrap_or("system"));
            let status = run("launchctl", &["print", &target], 6).await?;
            status
                .lines()
                .find_map(|l| l.trim().strip_prefix("state = "))
                .context("no runtime evidence")?
                .to_owned()
        }
        _ => crate::service::status(s).await?,
    };
    let observed = match state.as_str() {
        "running" | "active" => "running",
        "inactive" | "stopped" | "exited" | "not running" => "stopped",
        v if shared::digest(v) => "running",
        _ => anyhow::bail!("ambiguous runtime observation"),
    };
    Ok(observed)
}
pub(super) async fn observe(s: &V, t: &Task) -> Result<V> {
    let observed = stable_state(s).await?;
    sleep(Duration::from_millis(250)).await;
    ensure!(
        stable_state(s).await? == observed && t.args["binding"] == artifacts::binding(s).await?,
        "unstable observation"
    );
    Ok(
        json!({"prior":t.args["prior"],"challenge":t.args["challenge"],"observed":observed,"samples":2}),
    )
}
