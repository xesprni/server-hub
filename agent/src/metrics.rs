use super::*;
use std::process::Stdio;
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
pub async fn probe(client: &Client, p: &V) -> Result<()> {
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
            service::run("ping", &["-c", "1", target], 5).await?;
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
    let mut targets: Vec<String> = vec![];
    let mut next_probe = Instant::now();
    let url = format!("{}/sample", agent.config["monitor"].as_str().unwrap());
    let mut seq = 0;
    let mut extras = json!({});
    loop {
        let enabled = agent.enabled.read().await.clone();
        if !enabled.iter().any(|c| c == "monitor") {
            sleep(Duration::from_millis(400)).await;
            continue;
        }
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
                        let _permit=permits.acquire().await.expect("probe budget open");
                        let tries=p["attempts"].as_u64().unwrap_or(1).clamp(1,5);
                        let mut successes=0;let mut millis=0.;
                        for _ in 0..tries{
                            let start=Instant::now();
                            if matches!(timeout(Duration::from_secs(8),probe(&client,&p)).await,Ok(Ok(()))){successes+=1;millis+=start.elapsed().as_secs_f64()*1000.;}
                        }
                        json!({"source":name,"value":millis/successes.max(1) as f64,"ok":successes>0,"detail":{"carrier":p["carrier"],"attempts":tries,"loss":1.-successes as f64/tries as f64}})
                    });
                }
                while let Some(Ok(value)) = pending.join_next().await {
                    samples.push(value)
                }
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
            Err(_) => Duration::from_secs(5),
        };
        sleep(delay).await
    }
}
