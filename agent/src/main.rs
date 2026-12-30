mod artifacts;
mod files;
mod inventory;
mod metrics;
mod service;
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
fn field<'a>(v: &'a V, k: &str) -> Result<&'a str> {
    v[k].as_str().context("required field")
}
fn seconds(v: &V, k: &str, default: u64) -> Duration {
    Duration::from_secs(v[k].as_u64().unwrap_or(default).clamp(1, 3600))
}
struct Agent {
    config: V,
    state: PathBuf,
    identity: V,
    client: Client,
    caps: Vec<String>,
    enabled: tokio::sync::RwLock<Vec<String>>,
}
fn atomic(path: &Path, bytes: &[u8], mode: u32) -> Result<()> {
    use std::io::Write;
    use std::os::unix::fs::OpenOptionsExt;
    let tmp = path.with_file_name(format!(".{}", uuid::Uuid::new_v4()));
    let mut f = fs::OpenOptions::new()
        .create_new(true)
        .write(true)
        .mode(mode)
        .open(&tmp)?;
    f.write_all(bytes)?;
    f.sync_all()?;
    fs::rename(tmp, path)?;
    Ok(())
}
async fn post(client: &Client, url: &str, key: &str, v: &V) -> Result<V> {
    Ok(client
        .post(url)
        .bearer_auth(key)
        .json(v)
        .send()
        .await?
        .error_for_status()?
        .json()
        .await?)
}
fn endpoint(s: &str) -> Result<()> {
    let url = reqwest::Url::parse(s)?;
    ensure!(
        url.scheme() == "https"
            || (url.scheme() == "http"
                && matches!(url.host_str(), Some("127.0.0.1" | "localhost" | "[::1]"))),
        "TLS required"
    );
    Ok(())
}
impl Agent {
    async fn init(path: &Path) -> Result<Self> {
        let config: V = serde_json::from_slice(&fs::read(path)?)?;
        let state = PathBuf::from(field(&config, "state")?);
        ensure!(state.is_absolute(), "use absolute state directory");
        fs::create_dir_all(&state)?;
        ensure!(
            state.metadata()?.permissions().mode() & 0o077 == 0,
            "private state directory required"
        );
        let state = state.canonicalize()?;
        let caps: Vec<String> = serde_json::from_value(config["caps"].clone())?;
        let hub = field(&config, "hub")?;
        endpoint(hub)?;
        if let Some(m) = config["monitor"].as_str() {
            endpoint(m)?
        }
        let mut roots = vec![];
        if let Some(services) = config["services"].as_object() {
            for (name, s) in services {
                ensure!(id(name));
                if let Some(root) = s["files"].as_str() {
                    let p = PathBuf::from(root);
                    ensure!(
                        p.is_absolute()
                            && p.canonicalize()? == p
                            && p.is_dir()
                            && !state.starts_with(&p)
                            && !p.starts_with(&state)
                            && !path.canonicalize()?.starts_with(&p)
                            && !roots
                                .iter()
                                .any(|r: &PathBuf| p.starts_with(r) || r.starts_with(&p))
                            && !services
                                .values()
                                .filter_map(|x| x["driver"].as_str())
                                .any(|d| Path::new(d).starts_with(&p)),
                        "unsafe file root"
                    );
                    roots.push(p);
                }
            }
        }
        let client = Client::builder()
            .timeout(Duration::from_secs(10))
            .redirect(reqwest::redirect::Policy::none())
            .build()?;
        let identity_file = state.join("identity.json");
        let identity = if identity_file.exists() {
            serde_json::from_slice(&fs::read(identity_file)?)?
        } else {
            let enrollment = env::var("ENROLLMENT")?;
            let v=post(&client,&format!("{hub}/agent/register"),&enrollment,&json!({"protocol":1,"os":env::consts::OS,"arch":env::consts::ARCH,"version":VERSION,"caps":caps})).await?;
            atomic(&identity_file, &serde_json::to_vec(&v)?, 0o600)?;
            v
        };
        Ok(Self {
            config,
            state,
            identity,
            client,
            caps,
            enabled: Default::default(),
        })
    }
    async fn send(&self, op: &str, v: &V) -> Result<V> {
        post(
            &self.client,
            &format!("{}/agent/{op}", field(&self.config, "hub")?),
            field(&self.identity, "secret")?,
            v,
        )
        .await
    }
    async fn execute(&self, t: &Task, policy: &[String]) -> Result<V> {
        for caps in [self.caps.as_slice(), policy] {
            t.check(caps).map_err(anyhow::Error::msg)?
        }
        let s = &self.config["services"][&t.service];
        if t.adopted {
            ensure!(
                s.is_object() && t.args["binding"] == artifacts::binding(s)?,
                "local binding changed"
            )
        }
        match t.op.as_str() {
            "summary" | "network" | "processes" => metrics::diagnose(&t.op).await,
            "discover" => service::discover(&self.config).await,
            "read" | "write" | "list" | "file_chunk" | "file_meta" => files::handle(s, t),
            "file_stage" | "file_finish" => files::stage(&self.state, s, t),
            "upgrade" => service::upgrade(self, t).await,
            _ => service::operate(self, s, t).await,
        }
    }
    async fn poll(&self) -> Result<()> {
        files::expire(&self.state);
        let receipt = self.state.join("receipt.json");
        if receipt.exists() {
            let r: V = serde_json::from_slice(&fs::read(&receipt)?)?;
            self.send("result", &r).await?;
            fs::remove_file(&receipt)?;
            if r["result"]["data"]["staged"].is_string() && env::var_os("HUB_SUPERVISED").is_some()
            {
                std::process::exit(42)
            }
        }
        let ack = self.state.join("upgrade-result");
        let result = fs::read(&ack)
            .ok()
            .and_then(|b| serde_json::from_slice::<V>(&b).ok());
        let trial = env::var_os("HUB_CANDIDATE").is_some();
        let v=self.send("poll",&json!({"protocol":1,"version":VERSION,"caps":self.caps,"upgrade":result,"trial":trial})).await?;
        if let Some(policy) = v.get("policy") {
            *self.enabled.write().await = serde_json::from_value(policy.clone())?;
        }
        if result.is_some() {
            fs::remove_file(ack)?;
        }
        if trial {
            let monitor = v["policy"]
                .as_array()
                .is_some_and(|c| c.contains(&json!("monitor")))
                && self.config["monitor"].is_string();
            if monitor && !self.state.join("monitor-online").exists() {
                anyhow::bail!("waiting for monitor")
            }
            return Ok(());
        }
        if !v["task"].is_null() {
            let task: Task = serde_json::from_value(v["task"].clone())?;
            let policy: Vec<String> = serde_json::from_value(v["policy"].clone())?;
            let last = self.state.join("last.json");
            let saved = fs::read(&last)
                .ok()
                .and_then(|b| serde_json::from_slice::<V>(&b).ok())
                .unwrap_or(V::Null);
            let payload = if saved["id"] == task.id {
                if saved["result"]["unknown"] == true
                    && matches!(task.op.as_str(), "deploy" | "rollback")
                    && let Ok(data) = service::reconcile(self, &task, &policy).await
                {
                    let r = json!({"protocol":1,"id":task.id,"result":{"ok":true,"data":data,"at":shared::now()}});
                    atomic(&last, &serde_json::to_vec(&r)?, 0o600)?;
                    r
                } else {
                    saved
                }
            } else {
                let mut r = json!({"protocol":1,"id":task.id,"result":{"ok":false,"error":"interrupted, verify actual state","unknown":true}});
                atomic(&last, &serde_json::to_vec(&r)?, 0o600)?;
                r["result"] = match self.execute(&task, &policy).await {
                    Ok(data) => json!({"ok":true,"data":data,"at":shared::now()}),
                    Err(e) => {
                        json!({"ok":false,"unchanged":task.op=="deploy" && !matches!(e.to_string().as_str(),"switch failed"|"health check failed"),"error":e.to_string().chars().take(160).collect::<String>()})
                    }
                };
                atomic(&last, &serde_json::to_vec(&r)?, 0o600)?;
                r
            };
            atomic(&receipt, &serde_json::to_vec(&payload)?, 0o600)?;
        }
        Ok(())
    }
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
        let delay = if connected && agent.state.join("receipt.json").exists() {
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
