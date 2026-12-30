mod client;
mod journal;
mod policy;
mod tasks;
use client::post;
use journal::atomic;
use policy::{endpoint, field, seconds};
mod artifacts;
mod definitions;
mod directory;
mod discovery;
mod files;
mod gpu;
mod inventory;
mod lifecycle;
mod metrics;
mod release_asset;
mod service;
mod spool;
use anyhow::{Context, Result, ensure};
use reqwest::Client;
use serde_json::{Value as V, json};
use shared::{Task, id};
use std::{
    env, fs,
    os::unix::fs::PermissionsExt,
    path::{Path, PathBuf},
    sync::Arc,
    time::Duration,
};
use tokio::time::sleep;
const VERSION: &str = env!("CARGO_PKG_VERSION");
struct Agent {
    config: V,
    state: PathBuf,
    identity: V,
    client: Client,
    caps: Vec<String>,
    enabled: tokio::sync::RwLock<Vec<String>>,
    transport: std::sync::atomic::AtomicU8,
}
#[tokio::main]
async fn main() -> Result<()> {
    let file = env::args()
        .nth(1)
        .context("agent /absolute/path/to/policy.json")?;
    if file == "--version" {
        println!("{VERSION}");
        return Ok(());
    }
    let agent = Arc::new(Agent::init(Path::new(&file)).await?);
    let lock = fs::File::create(agent.state.join("lock"))?;
    lock.try_lock()?;
    if agent.caps.iter().any(|c| c == "monitor") && agent.config["monitor"].is_string() {
        tokio::spawn(metrics::run(agent.clone()));
    }
    loop {
        let connected = agent.poll().await.is_ok();
        if !connected {
            eprintln!("control unavailable, retrying")
        } else if env::var_os("HUB_SUPERVISED").is_some() {
            atomic(&agent.state.join("online"), VERSION.as_bytes(), 0o600)?
        };
        let delay = if env::var_os("HUB_CANDIDATE").is_some() {
            Duration::from_secs(1)
        } else if connected && agent.state.join("receipt.json").exists() {
            Duration::from_millis(25)
        } else {
            agent.config["pollMs"]
                .as_u64()
                .filter(|_| connected)
                .map(|v| Duration::from_millis(v.clamp(100, 60000)))
                .unwrap_or_else(|| seconds(&agent.config, "poll", 5))
        };
        sleep(delay).await
    }
}
