use super::*;
use service::run;
pub(super) async fn lifecycle(s: &V, action: &str) -> Result<String> {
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
