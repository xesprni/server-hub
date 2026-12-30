use super::*;
use service::run;

pub fn record(runtime: &str, line: &str) -> Option<V> {
    let mut parts = line.split('|');
    let name = parts.next()?;
    if !id(name) {
        return None;
    }
    let project = parts.next().unwrap_or_default();
    let service = parts.next().unwrap_or_default();
    let unit = parts.next().unwrap_or_default();
    let source = if id(project) && id(service) {
        format!("{project}.{service}")
    } else if id(unit) {
        unit.to_owned()
    } else {
        format!("{runtime}.{name}")
    };
    let stable = if id(&source) {
        source.clone()
    } else {
        shared::hash(&source)
    };
    Some(
        json!({"id":stable,"runtime":runtime,"source":source,"container":name,"unit":unit,"project":project,
        "service":service,"status":parts.next(),"version":parts.next(),"ready":false}),
    )
}
pub async fn metrics(name: &str, s: &V) -> Option<V> {
    let target = s["name"].as_str()?;
    if !id(target) {
        return None;
    }
    let runtime = s["runtime"].as_str()?;
    let (ok, detail) = match runtime {
        "docker" | "podman" => {
            let state = run(
                runtime,
                &[
                    "inspect",
                    "--format",
                    "{{.State.Status}} {{.State.ExitCode}}",
                    target,
                ],
                3,
            )
            .await
            .ok()?;
            let usage = run(
                runtime,
                &[
                    "stats",
                    "--no-stream",
                    "--format",
                    "{{.CPUPerc}} {{.MemUsage}}",
                    target,
                ],
                5,
            )
            .await
            .ok();
            (
                state.starts_with("running"),
                json!({"state":state,"usage":usage}),
            )
        }
        "systemd" | "quadlet" => {
            let mut args = vec![
                "show",
                "-p",
                "ActiveState,MemoryCurrent,CPUUsageNSec,Result,NRestarts",
                target,
            ];
            if s["domain"] == "user" {
                args.insert(0, "--user");
            }
            let detail = run("systemctl", &args, 3).await.ok()?;
            (
                detail.lines().any(|s| s == "ActiveState=active"),
                json!({"state":detail}),
            )
        }
        "launchd" => {
            let label = format!("{}/{}", s["domain"].as_str().unwrap_or("system"), target);
            let state = run("launchctl", &["print", &label], 3).await.ok()?;
            let lines = state
                .lines()
                .map(str::trim)
                .filter(|s| {
                    ["state = ", "pid = ", "last exit code = "]
                        .iter()
                        .any(|p| s.starts_with(p))
                })
                .take(4)
                .collect::<Vec<_>>();
            let pid = lines
                .iter()
                .find_map(|s| s.strip_prefix("pid = "))
                .and_then(|s| s.parse::<u32>().ok());
            let usage = if let Some(pid) = pid {
                run("ps", &["-p", &pid.to_string(), "-o", "%cpu=,rss="], 3)
                    .await
                    .ok()
            } else {
                None
            };
            (
                lines.contains(&"state = running"),
                json!({"state":lines,"cpu_rss":usage}),
            )
        }
        _ => {
            let version = run(s["driver"].as_str()?, &["status"], 3).await.ok();
            (
                version
                    .as_deref()
                    .is_some_and(|v| !matches!(v, "" | "absent" | "stopped" | "unknown")),
                json!({"version":version}),
            )
        }
    };
    Some(
        json!({"source":format!("svc-{}",name.chars().take(76).collect::<String>()),"ok":ok,"value":if ok{1}else{0},"detail":detail}),
    )
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn stable_names() {
        let a = record("docker", "web-1|site|web||running|rev1").unwrap();
        let b = record("docker", "web-2|site|web||running|rev2").unwrap();
        assert_eq!(a["id"], b["id"]);
        assert_ne!(
            a["id"],
            record("docker", "db|site|db||running|rev1").unwrap()["id"]
        );
        assert_eq!(
            record("podman", "db|||db.service|running|rev1").unwrap()["id"],
            "db.service"
        );
    }
}
