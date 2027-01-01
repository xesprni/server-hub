use super::{
    domain::{field, verify},
    integration::{self, Context},
    repository as db,
};
use crate::{domain::*, repository::Store};
use shared::vault::Keys;
use std::{env, net::SocketAddr, sync::Arc, time::Duration};
#[derive(Clone)]
pub(super) struct Hooks {
    db: Store,
    keys: Arc<Keys>,
    mode: &'static str,
}
impl Hooks {
    pub(super) async fn receive(
        &self,
        id: Uuid,
        raw: &[u8],
        stripe: &str,
        wise: &str,
        delivery: &str,
    ) -> Result<()> {
        let channel = db::channel(&self.db, id).await?;
        if channel["environment"] != self.mode {
            return Err(Error::Denied);
        }
        let secret = self
            .keys
            .open(&channel, "hook", field(&channel, "verifier")?)
            .ok_or(Error::Unavailable)?;
        let sig = if channel["kind"] == "stripe" {
            stripe
        } else {
            wise
        };
        let (event, lookup, debit) = verify::verify(raw, &channel, &secret, sig, delivery)?;
        if let Some(fact) = debit {
            return db::record_debit(&self.db, id, event, shared::hash(raw), fact).await;
        }
        let digest = if channel["kind"] == "crypto" {
            event.clone()
        } else {
            shared::hash(raw)
        };
        db::record(&self.db, id, event, digest, lookup).await
    }
}
struct Worker {
    db: Store,
    keys: Keys,
    client: reqwest::Client,
    mode: &'static str,
    callback: String,
    origin: String,
}
impl Worker {
    async fn job(&self, j: &V) -> Result<V> {
        let ch = &j["channel"];
        if ch["environment"] != self.mode {
            return Err(Error::Denied);
        }
        let key = self
            .keys
            .open(ch, "api", field(ch, "credential")?)
            .ok_or(Error::Unavailable)?;
        let c = Context {
            job: j,
            client: &self.client,
            key: &key,
            callback: &self.callback,
            origin: &self.origin,
        };
        let provider = super::PaymentProvider::select(field(ch, "kind")?)?.gateway(self.mode)?;
        match field(j, "job")? {
            "create" => provider.create(&c).await,
            "poll" | "expire" | "cancel" | "event" => provider.lookup(&c).await,
            "refund" if self.mode == "live" && j["dispatched"] == false => {
                let reference = provider.prepare_return(&c).await?;
                if reference.is_object() {
                    // Provider lookup already determined the return status.
                    return Ok(reference);
                }
                let mut permit = j.clone();
                permit["job"] = json!("dispatch");
                if db::finish(&self.db, &permit, json!({"external_id":reference})).await?
                    != "dispatch"
                {
                    return Ok(V::Null);
                }
                permit["job"] = json!("refund");
                permit["refund_external"] = reference;
                provider.refund(&Context { job: &permit, ..c }).await
            }
            "refund" if self.mode == "live" && ch["kind"] == "wise" => {
                // Correlation IDs are for tracing only. Do not POST twice.
                let confirmed = db::bank_return(&self.db, j).await?;
                let reference = if j["refund_external"].is_null() {
                    provider.prepare_return(&c).await?
                } else {
                    j["refund_external"].clone()
                };
                Ok(
                    json!({"state":if confirmed {"succeeded"}else{"pending"},"external_id":reference}),
                )
            }
            "refund" => provider.refund(&c).await,
            #[cfg(all(feature = "sandbox", debug_assertions))]
            "simulate" if self.mode == "sandbox" => {
                let data = integration::sandbox::prepare(&c)?;
                if db::finish(&self.db, j, data).await? == "simulated" {
                    integration::sandbox::notify(&c).await?;
                }
                Ok(V::Null)
            }
            _ => Err(Error::Denied),
        }
    }
    async fn process(&self, j: &V) -> Result<()> {
        let data = match self.job(j).await {
            Ok(data) => data,
            Err(Error::Unavailable) => json!({"error":true}),
            Err(_) if j["job"] == "refund" => json!({"state":"review"}),
            Err(_) => json!({"error":true}),
        };
        if !data.is_null() {
            db::finish(&self.db, j, data).await?;
        }
        Ok(())
    }
    async fn run(self) -> anyhow::Result<()> {
        loop {
            match db::claim(&self.db, self.mode).await {
                Ok(Some(j)) => {
                    if self.process(&j).await.is_err() {
                        eprintln!("payment job deferred");
                    }
                }
                Ok(None) => tokio::time::sleep(Duration::from_millis(280)).await,
                Err(_) => tokio::time::sleep(Duration::from_secs(2)).await,
            }
        }
    }
}
fn origin(name: &str, local: bool) -> anyhow::Result<String> {
    let value = env::var(name)?;
    let url = url::Url::parse(&value)?;
    anyhow::ensure!(
        url.origin().ascii_serialization() == value
            && if local {
                url.scheme() == "http" && url.host_str() == Some("127.0.0.1")
            } else {
                url.scheme() == "https"
            },
        "invalid payment origin"
    );
    Ok(value)
}
pub async fn private(url: &str, bind: SocketAddr, hook: bool) -> anyhow::Result<()> {
    let local = crate::config::sandbox_enabled(bind)?;
    anyhow::ensure!(
        local || env::var("ALLOW_LIVE_PAYMENTS").as_deref() == Ok("1"),
        "payments disabled"
    );
    let mode = if local { "sandbox" } else { "live" };
    let db = Store::connect_as(
        url,
        if hook {
            "portal_hook"
        } else {
            "portal_settlement"
        },
    )
    .await?;
    let keys = Keys::load(if hook { "HOOK_KEYS" } else { "PAYMENT_KEYS" })
        .ok_or_else(|| anyhow::anyhow!("key ring required"))?;
    if hook {
        let app = super::presenter::listener(Hooks {
            db,
            keys: Arc::new(keys),
            mode,
        });
        super::presenter::serve(bind, app).await?;
        Ok(())
    } else {
        Worker {
            db,
            keys,
            mode,
            client: integration::transport(local)?,
            callback: origin("HOOK_URL", local)?,
            origin: if local {
                String::new()
            } else {
                origin("PORTAL_ORIGIN", false)?
            },
        }
        .run()
        .await
    }
}
