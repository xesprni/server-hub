use super::*;
use std::time::Instant;
use sysinfo::{Disks, Networks, System};
use tokio::{net::TcpStream, time::timeout};
pub async fn diagnose(op: &str) -> Result<V> {
    if op == "network" {
        let names = Networks::new_with_refreshed_list();
        return Ok(json!(
            names
                .values()
                .map(|n| json!({"rx":n.total_received(),"tx":n.total_transmitted()}))
                .collect::<Vec<_>>()
        ));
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
async fn probe(client: &Client, p: &V) -> Result<()> {
    let target = field(p, "target")?;
    match field(p, "kind")? {
        "http" | "https" => ensure!(client.get(target).send().await?.status().is_success()),
        "tcp" => {
            TcpStream::connect(target).await?;
        }
        "icmp" => {
            ensure!(!target.starts_with('-'));
            service::run("ping", &["-c", "1", target], 5).await?;
        }
        "tls" => {
            let output = service::run(
                "openssl",
                &[
                    "s_client",
                    "-connect",
                    target,
                    "-servername",
                    field(p, "name")?,
                    "-verify_return_error",
                    "-verify_hostname",
                    field(p, "name")?,
                ],
                6,
            )
            .await?;
            use std::process::Stdio;
            use tokio::io::AsyncWriteExt;
            let mut cmd = tokio::process::Command::new("openssl")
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
                .unwrap()
                .write_all(output.as_bytes())
                .await?;
            ensure!(cmd.wait().await?.success())
        }
        _ => anyhow::bail!("unsupported probe"),
    }
    Ok(())
}
async fn optional_metrics() -> V {
    let gpu = service::run(
        "nvidia-smi",
        &[
            "--query-gpu=utilization.gpu",
            "--format=csv,noheader,nounits",
        ],
        3,
    )
    .await
    .ok()
    .and_then(|s| s.lines().next()?.parse::<u32>().ok());
    let connections = if cfg!(target_os = "linux") {
        fs::read_to_string("/proc/net/tcp")
            .ok()
            .map(|s| s.lines().skip(1).count())
    } else {
        service::run("netstat", &["-an", "-p", "tcp"], 3)
            .await
            .ok()
            .map(|s| s.lines().filter(|s| s.starts_with("tcp")).count())
    };
    let mut sys = System::new();
    sys.refresh_processes_specifics(
        sysinfo::ProcessesToUpdate::All,
        true,
        sysinfo::ProcessRefreshKind::nothing(),
    );
    json!({"gpu":gpu,"gpu_status":if gpu.is_none(){"no readable NVIDIA sensor"}else{"ok"},"connections":connections,"processes":sys.processes().len()})
}
pub async fn run(agent: Arc<Agent>) {
    let mut nets = Networks::new_with_refreshed_list();
    let mut sys = System::new();
    sys.refresh_cpu_all();
    let mut last = Instant::now();
    let mut targets = vec![];
    let mut next_probe = Instant::now();
    let url = format!("{}/sample", agent.config["monitor"].as_str().unwrap());
    let mut seq = 0;
    let mut extras = json!({});
    loop {
        sys.refresh_cpu_all();
        sys.refresh_memory();
        nets.refresh(true);
        let (rx, tx) = nets.iter().fold((0, 0), |(a, b), (_, n)| {
            (a + n.received(), b + n.transmitted())
        });
        let elapsed = last.elapsed().as_secs_f64().max(1.);
        last = Instant::now();
        let disks = Disks::new_with_refreshed_list();
        let disk=disks.iter().map(|d|json!({"size":d.total_space(),"free":d.available_space(),"read":d.usage().total_read_bytes,"written":d.usage().total_written_bytes})).take(8).collect::<Vec<_>>();
        let mut samples = vec![
            json!({"source":"host","value":sys.global_cpu_usage(),"bytes":rx+tx,"detail":{"ram":sys.used_memory(),"memory":sys.total_memory(),"rx":rx as f64/elapsed,"tx":tx as f64/elapsed,"disk":disk,"load":System::load_average().one,"system":extras}}),
        ];
        if Instant::now() >= next_probe {
            extras = optional_metrics().await;
            samples[0]["detail"]["system"] = extras.clone();
            if agent.caps.iter().any(|c| c == "discover")
                && agent.config["serviceMetrics"] == true
                && let Some(services) = agent.config["services"].as_object()
            {
                for (name, s) in services.iter().take(12) {
                    if let Some(driver) = s["driver"].as_str() {
                        let ok = service::run(driver, &["status"], 3).await.is_ok();
                        samples.push(json!({"source":format!("svc-{}",name.chars().take(76).collect::<String>()),"value":if ok{1}else{0},"ok":ok}));
                    }
                }
            }
            for name in targets.iter().take(27) {
                let p = &agent.config["probes"][name];
                if !p.is_object() {
                    continue;
                }
                let start = Instant::now();
                let ok = matches!(
                    timeout(Duration::from_secs(8), probe(&agent.client, p)).await,
                    Ok(Ok(()))
                );
                samples.push(json!({"source":name,"value":start.elapsed().as_millis(),"ok":ok}));
            }
            next_probe = Instant::now() + seconds(&agent.config, "probeInterval", 60);
        }
        seq = (seq + 1).max(shared::now() * 1000);
        let payload =
            json!({"host":agent.identity["host"],"seq":seq,"at":shared::now(),"samples":samples});
        let delay = match post(
            &agent.client,
            &url,
            agent.identity["monitor"].as_str().unwrap_or(""),
            &payload,
        )
        .await
        {
            Ok(v) => {
                if agent.caps.iter().any(|c| c == "probe") {
                    targets = serde_json::from_value::<Vec<String>>(v["targets"].clone())
                        .unwrap_or_default()
                }
                seconds(&v, "interval", 60)
            }
            Err(_) => Duration::from_secs(5),
        };
        sleep(delay).await
    }
}
