use super::*;
use std::process::Stdio;
use std::time::Instant;
use sysinfo::{Disks, Networks, System};
use tokio::{net::TcpStream, time::timeout};
pub async fn diagnose(op: &str) -> Result<V> {
    let request = op.to_string();
    let mut info = tokio::task::spawn_blocking(move || diagnostic(&request)).await??;
    if op == "network" {
        let ports = if cfg!(target_os = "linux") {
            service::run("ss", &["-lntuH"], 4).await
        } else {
            service::run("netstat", &["-an", "-p", "tcp"], 4).await
        };
        info["listening"] = ports
            .ok()
            .map(|s| {
                json!(
                    s.lines()
                        .filter(|l| l.contains("LISTEN") || l.contains("UNCONN"))
                        .take(512)
                        .map(|l| l.chars().take(220).collect::<String>())
                        .collect::<Vec<_>>()
                )
            })
            .unwrap_or(V::Null);
    }
    Ok(info)
}
fn external(name: &str) -> bool {
    ![
        "lo", "docker", "veth", "virbr", "br-", "cni", "flannel", "utun", "bridge", "awdl", "llw",
    ]
    .iter()
    .any(|prefix| name.starts_with(prefix))
}
fn diagnostic(op: &str) -> Result<V> {
    if op == "network" {
        return Ok(
            json!({"interfaces":Networks::new_with_refreshed_list().iter().filter(|(k,_)|external(k)).map(|(name,n)|json!({"name":name,"rx":n.total_received(),"tx":n.total_transmitted()})).take(128).collect::<Vec<_>>()}),
        );
    }
    if op == "processes" {
        return Ok(json!(System::new_all().processes().iter().take(300).map(|(pid,p)|json!({"pid":pid.as_u32(),"name":p.name().to_string_lossy(),"memory":p.memory()})).collect::<Vec<_>>()));
    }
    let mut sys = System::new();
    sys.refresh_memory();
    Ok(
        json!({"os":env::consts::OS,"arch":env::consts::ARCH,"ram":sys.total_memory(),"uptime":System::uptime(),"source":"agent","collected":shared::now()}),
    )
}
pub async fn probe(client: &Client, p: &V) -> Result<f64> {
    let mut start = Instant::now();
    let target = field(p, "target")?;
    match field(p, "kind")? {
        "http" | "https" => {
            let parsed = reqwest::Url::parse(target)?;
            ensure!(parsed.scheme() == field(p, "kind")?, "scheme mismatch");
            let custom = if let Some(ca) = p["caFile"].as_str() {
                Some(
                    Client::builder()
                        .add_root_certificate(reqwest::Certificate::from_pem(&fs::read(ca)?)?)
                        .redirect(reqwest::redirect::Policy::none())
                        .build()?,
                )
            } else {
                None
            };
            start = Instant::now();
            ensure!(
                custom
                    .as_ref()
                    .unwrap_or(client)
                    .get(target)
                    .send()
                    .await?
                    .status()
                    .is_success()
            )
        }
        "tcp" => {
            TcpStream::connect(target).await?;
        }
        "icmp" => {
            ensure!(!target.starts_with('-'));
            let output = service::run("ping", &["-c", "1", target], 5).await?;
            let ms = output
                .split_whitespace()
                .find_map(|s| s.strip_prefix("time=").or_else(|| s.strip_prefix("time<")))
                .context("no ICMP timing")?;
            return Ok(ms.parse()?);
        }
        "tls" => {
            let name = field(p, "name")?;
            let tool = p["openssl"].as_str().unwrap_or("openssl");
            let mut options = vec![
                "s_client",
                "-connect",
                target,
                "-servername",
                name,
                "-verify_return_error",
                "-verify_hostname",
                name,
            ];
            if let Some(ca) = p["caFile"].as_str() {
                options.extend(["-CAfile", ca]);
            }
            let output = service::run(tool, &options, 6).await?;
            let elapsed = start.elapsed().as_secs_f64() * 1000.;
            use tokio::io::AsyncWriteExt;
            let mut cmd = tokio::process::Command::new(tool)
                .args([
                    "x509",
                    "-noout",
                    "-checkend",
                    &p["warnSeconds"].as_u64().unwrap_or(604800).to_string(),
                ])
                .env_remove("ENROLLMENT")
                .kill_on_drop(true)
                .stdin(Stdio::piped())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .spawn()?;
            cmd.stdin
                .take()
                .context("certificate input")?
                .write_all(output.as_bytes())
                .await?;
            ensure!(cmd.wait().await?.success());
            return Ok(elapsed);
        }
        _ => anyhow::bail!("unsupported probe"),
    }
    Ok(start.elapsed().as_secs_f64() * 1000.)
}
async fn optional_metrics() -> V {
    let mut gpu = gpu::collect().await;
    let connections = if cfg!(target_os = "linux") {
        tokio::fs::read_to_string("/proc/net/tcp")
            .await
            .ok()
            .map(|s| s.lines().skip(1).count())
    } else {
        service::run("netstat", &["-an", "-p", "tcp"], 3)
            .await
            .ok()
            .map(|s| s.lines().filter(|s| s.starts_with("tcp")).count())
    };
    let processes = tokio::task::spawn_blocking(|| {
        let mut sys = System::new();
        sys.refresh_processes_specifics(
            sysinfo::ProcessesToUpdate::All,
            true,
            sysinfo::ProcessRefreshKind::nothing(),
        );
        sys.processes().len()
    })
    .await
    .ok();
    gpu["connections"] = json!(connections);
    gpu["processes"] = json!(processes);
    gpu
}
pub async fn run(agent: Arc<Agent>) {
    let mut nets = Networks::new_with_refreshed_list();
    let mut sys = System::new();
    sys.refresh_cpu_all();
    let mut last = Instant::now();
    let mut targets: Vec<String> = vec![];
    let mut next_probe = Instant::now();
    let Some(host) = agent.config["monitor"].as_str() else {
        return;
    };
    let url = format!("{host}/sample");
    let mut seq = 0;
    let mut unavailable = 0u8;
    let mut extras = json!({});
    loop {
        let enabled = agent.enabled.read().await.clone();
        if !enabled.iter().any(|c| c == "monitor") {
            sleep(Duration::from_millis(400)).await;
            continue;
        }
        let allowed = agent.config["interfaces"].as_array().cloned();
        let Ok((new_sys,new_nets,rx,tx,disk))=tokio::task::spawn_blocking(move||{
        sys.refresh_cpu_all();
        sys.refresh_memory();
        nets.refresh(true);
        let (rx, tx) = nets.iter().filter(|(name,_)|allowed.as_ref().map_or_else(||external(name),|l|l.iter().any(|v|v==*name))).fold((0, 0), |(a, b), (_, n)| {
            (a + n.received(), b + n.transmitted())
        });

        let disks = Disks::new_with_refreshed_list();
        let disk=disks.iter().map(|d|json!({"size":d.total_space(),"free":d.available_space(),"read":d.usage().total_read_bytes,"written":d.usage().total_written_bytes})).take(8).collect::<Vec<_>>();
(sys,nets,rx,tx,disk)}).await else{return};
        sys = new_sys;
        nets = new_nets;
        let elapsed = last.elapsed().as_secs_f64().max(1.);
        last = Instant::now();
        let mut samples = vec![
            json!({"source":"host","value":sys.global_cpu_usage(),"bytes":rx+tx,"detail":{"uptime":System::uptime(),"swap":sys.used_swap(),"swapTotal":sys.total_swap(),"ram":sys.used_memory(),"memory":sys.total_memory(),"rx":rx as f64/elapsed,"tx":tx as f64/elapsed,"disk":disk,"load":System::load_average().one,"system":extras}}),
        ];
        if Instant::now() >= next_probe {
            extras = optional_metrics().await;
            samples[0]["detail"]["system"] = extras.clone();
            if enabled.iter().any(|c| c == "discover")
                && agent.caps.iter().any(|c| c == "discover")
                && agent.config["serviceMetrics"] == true
                && let Some(services) = agent.config["services"].as_object()
            {
                for (name, s) in services.iter().take(12) {
                    if let Some(sample) = crate::inventory::metrics(name, s).await {
                        samples.push(sample)
                    }
                }
            }
            if enabled.iter().any(|c| c == "probe") && agent.caps.iter().any(|c| c == "probe") {
                let mut pending = tokio::task::JoinSet::new();
                let budget = Arc::new(tokio::sync::Semaphore::new(6));
                for name in targets.iter().take(27) {
                    let p = agent.config["probes"][name].clone();
                    if !p.is_object() {
                        continue;
                    }
                    let permits = budget.clone();
                    let client = agent.client.clone();
                    let name = name.clone();
                    pending.spawn(async move{
                        let Ok(_permit)=permits.acquire().await else{return V::Null};
                        let tries=p["attempts"].as_u64().unwrap_or(1).clamp(1,5);
                        let mut successes=0;let mut millis=0.;
                        for _ in 0..tries{
                            if let Ok(Ok(ms))=timeout(Duration::from_secs(8),probe(&client,&p)).await{successes+=1;millis+=ms;}
                        }
                        json!({"source":name,"value":if successes>0{Some(millis/successes as f64)}else{None},"ok":successes>0,"detail":{"metric":match p["kind"].as_str(){Some("icmp")=>"rtt",Some("tls")=>"openssl_handshake",_=>"request"},"carrier":p["carrier"],"attempts":tries,"loss":1.-successes as f64/tries as f64}})
                    });
                }
                while let Some(Ok(value)) = pending.join_next().await {
                    if !value.is_null() {
                        samples.push(value)
                    }
                }
            }
            next_probe = Instant::now() + seconds(&agent.config, "probeInterval", 60);
        }
        seq = (seq + 1).max(shared::now() * 1000);
        let payload =
            json!({"host":agent.identity["host"],"seq":seq,"at":shared::now(),"samples":samples});
        let delay = match client::sample(
            &agent.client,
            &url,
            agent.identity["monitor"].as_str().unwrap_or(""),
            &payload,
        )
        .await
        {
            Ok(client::Sampling::Limited(delay)) => {
                unavailable = 0;
                delay
            }
            Ok(client::Sampling::Data(v)) => {
                unavailable = 0;
                agent
                    .transport
                    .store(1, std::sync::atomic::Ordering::Relaxed);
                if env::var_os("HUB_CANDIDATE").is_some() {
                    let _ = atomic(
                        &agent.state.join("monitor-online"),
                        VERSION.as_bytes(),
                        0o600,
                    );
                }
                if agent.caps.iter().any(|c| c == "probe") {
                    targets = serde_json::from_value::<Vec<String>>(v["targets"].clone())
                        .unwrap_or_default()
                }
                seconds(&v, "interval", 60)
            }
            Err(_) => {
                unavailable = unavailable.saturating_add(1);
                if unavailable >= 3 {
                    agent
                        .transport
                        .store(2, std::sync::atomic::Ordering::Relaxed)
                }
                Duration::from_secs((1u64 << unavailable.min(6)).min(60))
            }
        };
        sleep(delay).await
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn network_scope() {
        for n in ["lo", "lo0", "docker0", "br-abc", "veth291"] {
            assert!(!external(n))
        }
        assert!(external("en0"));
        assert!(external("eth0"))
    }
}
