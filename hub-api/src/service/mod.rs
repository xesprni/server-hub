//! Application entry points own transaction scope. Adapters never receive a connection.
use crate::{
    config::setting,
    domain::*,
    repository::{Store, Tx},
};

/// Each module supplies its own use case and explicitly opts into sensitive capabilities.
pub(crate) trait Action: Sized + 'static {
    fn run(tx: &Tx, actor: &Actor, cmd: &Command<'_>) -> impl Future<Output = Result<V>> + Send;
    fn execute(hub: &Hub, cmd: Command<'_>) -> impl Future<Output = Result<V>> + Send {
        hub.execute::<Self>(cmd)
    }
    fn authorize(_: &Actor, _: &Command<'_>) -> Result<()> {
        Ok(())
    }
    fn created_target<'a>(_: &str, _: &'a V) -> Option<&'a str> {
        None
    }
    fn scoped(_: &str) -> bool {
        false
    }
    fn idempotent(_: &str) -> bool {
        false
    }
    fn issued(_: &str) -> Option<&'static str> {
        None
    }
    fn invalidate(_: &str) -> Option<bool> {
        None
    }
    fn validate(_: &str, _: &V) -> Result<()> {
        Ok(())
    }
}
#[derive(Clone)]
pub struct Hub {
    pub(crate) store: Store,
    on_access_change: fn(Hub, bool),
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
    pub async fn connect(
        url: &str,
        bootstrap: Option<String>,
        on_access_change: fn(Hub, bool),
    ) -> anyhow::Result<Self> {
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
            on_access_change,
            authenticated: std::sync::Arc::new(rate::Budget::new(
                setting("CREDENTIAL_RPS", 1000),
                16384,
            )),
        })
    }
    pub(crate) fn authenticated(&self, key: &str) -> Result<()> {
        ensure(
            self.authenticated.take(key),
            Error(Failure::Busy, "credential limit"),
        )
    }
    pub async fn ready(&self) -> Result<()> {
        self.store.ready().await
    }
    pub(crate) async fn execute<A: Action>(&self, cmd: Command<'_>) -> Result<V> {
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
            Ok(a) => run_command::<A>(&tx, &a, &cmd).await,
            Err(e) => Err(e),
        };
        let audit = Audit {
            actor: &name,
            action: cmd.operation,
            target: r
                .as_ref()
                .ok()
                .and_then(|result| A::created_target(cmd.operation, result))
                .unwrap_or(cmd.target),
            request_id: Some(cmd.request_id),
            result: r.as_ref().map_or_else(|e| e.0.code(), |_| 200),
        };
        if r.is_ok() {
            tx.audit(audit).await?;
            tx.commit().await?;
            if let Some(revoked) = A::invalidate(cmd.operation) {
                (self.on_access_change)(self.clone(), revoked);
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
async fn run_command<A: Action>(tx: &Tx, a: &Actor, cmd: &Command<'_>) -> Result<V> {
    let op = cmd.operation;
    let v = cmd.body;
    if !a.scope.is_empty() && !A::scoped(op) {
        return Err(DENY);
    }
    A::authorize(a, cmd)?;
    let Some(k) = cmd.idempotency else {
        return A::run(tx, a, cmd).await;
    };
    ensure(id(k) && A::idempotent(op), BAD)?;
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
    let result = A::run(tx, a, cmd).await?;
    tx.remember(
        key,
        result.clone(),
        now() + setting("IDEMPOTENCY_SECONDS", 86400),
    )
    .await?;
    Ok(result)
}

use crate::repository::{Credentials, Readiness};
