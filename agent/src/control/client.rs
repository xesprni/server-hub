//! Transport converts control-plane messages. Execution stays in the task service.
use super::*;
pub(crate) async fn post(client: &Client, url: &str, key: &str, v: &V) -> Result<V> {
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

impl Agent {
    pub async fn init(path: &Path) -> Result<Self> {
        let (config, state, caps) = policy::read(path)?;
        let hub = field(&config, "hub")?;
        let client = Client::builder()
            .timeout(Duration::from_secs(10))
            .redirect(reqwest::redirect::Policy::none())
            .build()?;

        let identity = if let Some(v) = journal::read(&state, "identity.json")? {
            v
        } else {
            let enrollment = env::var("ENROLLMENT")?;
            let v=post(&client,&format!("{hub}/agent/register"),&enrollment,&json!({"protocol":shared::PROTOCOL,"os":env::consts::OS,"arch":env::consts::ARCH,"version":VERSION,"caps":caps})).await?;
            journal::save(&state, "identity.json", &v)?;
            v
        };
        Ok(Self {
            config,
            state,
            identity,
            client,
            caps,
            enabled: Default::default(),
            transport: Default::default(),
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

    pub async fn poll(&self) -> Result<()> {
        files::expire(&self.state, None);
        if let Some(receipt) = journal::read(&self.state, "receipt.json")? {
            let ack = self.send("result", &receipt).await?;
            journal::acknowledged(&self.state, "receipt.json")?;
            if ack["activate"] == true
                && receipt["result"]["data"]["staged"].is_string()
                && env::var_os("HUB_SUPERVISED").is_some()
            {
                std::process::exit(42)
            }
        }
        let result = journal::read(&self.state, "upgrade-result")?;
        let trial = env::var_os("HUB_CANDIDATE").is_some();
        let v=self.send("poll",&json!({"protocol":shared::PROTOCOL,"version":VERSION,"caps":self.caps,"upgrade":result,"trial":trial,"monitor_unreachable":match self.transport.load(std::sync::atomic::Ordering::Relaxed){1=>Some(false),2=>Some(true),_=>None},"spooled":self.state.join("parts").exists()})).await?;
        if let Some(list) = v["active_transfers"].as_array() {
            files::expire(&self.state, Some(list))
        }
        if let Some(policy) = v.get("policy") {
            *self.enabled.write().await = serde_json::from_value(policy.clone())?;
        }
        if result.is_some() {
            journal::acknowledged(&self.state, "upgrade-result")?;
        }
        if trial {
            let monitor = self.caps.iter().any(|c| c == "monitor")
                && v["policy"]
                    .as_array()
                    .is_some_and(|c| c.contains(&json!("monitor")))
                && self.config["monitor"].is_string();
            if monitor && !self.state.join("monitor-online").exists() {
                anyhow::bail!("waiting for monitor")
            }
            return Ok(());
        }

        if let Some(task) = v.get("task") {
            let task: Task = serde_json::from_value(task.clone())?;
            let policy: Vec<String> = serde_json::from_value(v["policy"].clone())?;
            let response = self.process(task, &policy).await?;
            journal::save(&self.state, "receipt.json", &response)?;
        }
        Ok(())
    }
}
