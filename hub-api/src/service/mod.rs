//! Application entry points own transaction scope. Adapters never receive a connection.
use crate::{
    config::{setting, token},
    domain::*,
    repository::{Store, Tx},
};
mod accounts;
mod agent;
mod background;
mod display;
mod hosts;
mod inspection;
mod monitoring;
mod nodes;
mod overview;
mod release;
mod subscriptions;
mod sync;
mod traffic;
mod transfers;
mod upgrades;

#[derive(Clone)]
pub struct Hub {
    store: Store,
    authenticated: std::sync::Arc<rate::Budget>,
}
pub struct Command<'a> {
    pub operation: &'static str,
    pub body: &'a V,
    pub credential: &'a str,
    pub idempotency: Option<&'a str>,
    pub request_id: &'a str,
    pub target: &'a str,
}
impl Hub {
    pub async fn connect(url: &str, bootstrap: Option<String>) -> anyhow::Result<Self> {
        let store = Store::connect(url, setting("DB_POOL", 16) as u32, bootstrap.is_some()).await?;
        if let Some(key) = bootstrap {
            anyhow::ensure!((32..=256).contains(&key.len()), "bootstrap key length");
            let tx = store.begin().await?;
            tx.bootstrap(hash(key))
                .await
                .map_err(|_| anyhow::anyhow!("bootstrap failed"))?;
            tx.commit()
                .await
                .map_err(|_| anyhow::anyhow!("bootstrap commit failed"))?;
        }
        Ok(Self {
            store,
            authenticated: std::sync::Arc::new(rate::Budget::new(
                setting("CREDENTIAL_RPS", 1000),
                16384,
            )),
        })
    }
    fn authenticated(&self, key: &str) -> Result<()> {
        ensure(
            self.authenticated.take(key),
            Error(Failure::Busy, "credential limit"),
        )
    }
    pub async fn ready(&self) -> Result<()> {
        self.store.ready().await
    }
    pub async fn execute(&self, cmd: Command<'_>) -> Result<V> {
        ensure(!cmd.credential.is_empty(), AUTH)?;
        if monitoring::remote(&cmd) {
            return self.remote(cmd).await;
        }
        let tx = self.store.begin().await?;
        if cmd.operation == "logout" {
            tx.serialize(cmd.credential).await?;
        }
        let actor = tx.identify(cmd.credential, cmd.operation == "login").await;
        let identified = actor.is_ok();
        if identified {
            self.authenticated(cmd.credential)?;
        }
        let name = actor.as_ref().map_or("anonymous", |a| &a.name).to_owned();
        let r = match actor {
            Ok(a) => run_command(&tx, &a, &cmd).await,
            Err(e) => Err(e),
        };
        let audit = Audit {
            actor: &name,
            action: cmd.operation,
            target: cmd.target,
            request_id: Some(cmd.request_id),
            result: r.as_ref().map_or_else(|e| e.0.code(), |_| 200),
        };
        if r.is_ok() {
            tx.audit(audit).await?;
            tx.commit().await?;
            if matches!(
                cmd.operation,
                "grant" | "role" | "logout" | "moveHost" | "policy" | "revoke"
            ) && std::env::var("MONITOR_URL").is_ok()
            {
                let s = self.clone();
                let revoked = cmd.operation == "revoke";
                tokio::spawn(async move {
                    if revoked {
                        let cfg = s.clone();
                        tokio::spawn(async move {
                            if let Err(e) = cfg.push_monitor().await {
                                eprintln!("credential revocation retry: {e}")
                            }
                        });
                    }
                    if let Err(e) = s.flush_access().await {
                        eprintln!("monitor revocation retry: {e}")
                    }
                });
            }
        } else {
            // Denials must survive a business rollback without partially applying the command.
            tx.rollback().await?;
            if identified || r.as_ref().err() != Some(&AUTH) {
                self.store.audit(audit).await?;
            }
        }
        r
    }
}
async fn run_command(tx: &Tx, a: &Actor, cmd: &Command<'_>) -> Result<V> {
    let op = cmd.operation;
    let v = cmd.body;
    if !a.scope.is_empty() && !matches!(op, "me" | "artifact" | "detail") {
        return Err(DENY);
    }
    let Some(k) = cmd.idempotency else {
        return dispatch(tx, a, op, v, cmd.credential).await;
    };
    ensure(
        id(k)
            && matches!(
                op,
                "task"
                    | "file"
                    | "release"
                    | "nodeDeploy"
                    | "decide"
                    | "reset"
                    | "adopt"
                    | "newUpgrade"
            ),
        BAD,
    )?;
    let key = CommandKey {
        actor: &a.name,
        op,
        key_hash: hash(k),
        body_hash: hash(v.to_string()),
        grant_hash: hash(json!([a.groups, a.perms, a.scope]).to_string()),
    };
    tx.serialize(&key.key_hash).await?;
    if let Some((body, grant, result)) = tx.command(&key).await? {
        ensure(grant == key.grant_hash, DENY)?;
        ensure(body == key.body_hash, CONFLICT)?;
        return Ok(result);
    }
    let result = dispatch(tx, a, op, v, cmd.credential).await?;
    tx.remember(
        key,
        result.clone(),
        now() + setting("IDEMPOTENCY_SECONDS", 86400),
    )
    .await?;
    Ok(result)
}
async fn dispatch(tx: &Tx, a: &Actor, op: &str, v: &V, digest: &str) -> Result<V> {
    match op {
        "disableDisplays" | "displays" | "grantDisplay" | "revokeDisplay" => {
            display::manage(tx, a, op, v).await
        }
        "me" | "login" | "logout" | "roles" | "role" | "grant" | "grants" | "audit" => {
            accounts::manage(tx, a, op, v, digest).await
        }
        "nodePlan" | "nodeDeploy" | "artifact" | "artifacts" | "configure" | "policies"
        | "plan" | "release" | "releases" | "detail" | "decide" => {
            release::manage(tx, a, op, v).await
        }
        "machine" | "machines" | "rotateNode" | "rotateMachine" | "revokeMachine"
        | "revokeNode" | "node" | "editNode" | "nodes" | "nodeGroups" => {
            nodes::manage(tx, a, op, v).await
        }
        "subscription" | "subscriptions" | "editSub" | "sub" | "credential" | "rotate"
        | "reset" => subscriptions::manage(tx, a, op, v).await,
        "quotaEvents" | "traffic" | "reports" => traffic::list(tx, a, op, v).await,
        "summary" | "monitorSettings" | "notifications" | "probes" | "setProbes" | "channels"
        | "ticket" | "metrics" | "incidents" | "rules" | "ruleList" | "capacity" => {
            monitoring::manage(tx, a, op, v).await
        }
        "inspectTask" | "fenceTask" => inspection::request(tx, a, op, v).await,
        "transfer" | "transferStatus" | "putPart" | "getPart" | "finishTransfer"
        | "cancelTransfer" => transfers::manage(tx, a, op, v).await,
        "upgrades" | "newUpgrade" => upgrades::manage(tx, a, v, op == "newUpgrade").await,
        _ => hosts::manage(tx, a, op, v).await,
    }
}
