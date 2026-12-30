use super::*;
use service::{run, status};
fn unit_name(line: &str) -> Option<&str> {
    line.trim_start()
        .trim_start_matches('●')
        .split_whitespace()
        .next()
}
async fn scan(runtime: &str) -> Result<String> {
    match runtime {
        "docker" | "podman" => run(runtime, &["ps","-a","--format",r#"{{.Names}}|{{.Label "com.docker.compose.project"}}|{{.Label "com.docker.compose.service"}}|{{.Label "PODMAN_SYSTEMD_UNIT"}}|{{.Status}}|{{.Image}}"#],5).await,
        "systemd" => {
            run(
                "systemctl",
                &["list-units","--all","--plain", "--type=service", "--no-pager", "--no-legend"],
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
    let mut engines = json!({"local":"ready"});
    let mut instances = vec![];
    let mut runtimes = config["engines"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(V::as_str)
        .collect::<Vec<_>>();
    runtimes.sort_by_key(|r| *r == "systemd");
    runtimes.dedup();
    for rt in runtimes {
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
                for line in output.lines() {
                    if instances.len() >= 500 {
                        engines[rt] = json!("partial: 500 instance limit");
                        break;
                    }
                    if matches!(rt, "docker" | "podman") {
                        if let Some(c) = inventory::record(rt, line) {
                            instances.push(c);
                        }
                        continue;
                    }
                    let name = if rt == "launchd" {
                        line.split_whitespace().nth(2)
                    } else {
                        unit_name(line)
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
    let mut seen = std::collections::HashSet::new();
    instances.reverse();
    instances.retain(|i| seen.insert(i["id"].to_string()));
    instances.reverse();
    let mut bytes = 0;
    instances.sort_by_key(|v| v["approved"].is_null());
    instances.retain(|i| {
        bytes += i.to_string().len() + 1;
        if bytes > 420000 || seen.len() > 500 && bytes > 380000 {
            if let Some(rt) = i["runtime"].as_str().or_else(|| i["source"].as_str()) {
                engines[rt] = json!("partial: inventory size limit")
            }
            return false;
        }
        true
    });
    if instances.len() > 500 {
        for i in instances.drain(500..) {
            if let Some(rt) = i["runtime"].as_str().or_else(|| i["source"].as_str()) {
                engines[rt] = json!("partial: inventory count")
            }
        }
    }
    Ok(json!({"engines":engines,"instances":instances}))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn failed_units() {
        assert_eq!(
            unit_name("● broken.service loaded failed failed"),
            Some("broken.service")
        )
    }
}
