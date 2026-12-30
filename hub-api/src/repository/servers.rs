use super::*;
use nodes::{Column as N, Entity as Nodes};
use sea_orm::PaginatorTrait;
use std::collections::HashMap;
impl From<nodes::Model> for Node {
    fn from(n: nodes::Model) -> Self {
        Self {
            name: n.name,
            address: n.address,
            port: n.port,
            group: n.grp,
            enabled: n.enabled,
            machine: n.machine,
            host: n.host,
            service: n.service,
            routes: n.routes,
        }
    }
}
impl Tx {
    pub async fn linked_nodes(
        &self,
        hosts: &[String],
        service: &str,
    ) -> Result<HashMap<String, Vec<String>>> {
        let links = Nodes::find()
            .select_only()
            .columns([N::Host, N::Name])
            .filter(N::Host.is_in(hosts))
            .filter(N::Service.eq(service))
            .order_by_asc(N::Id)
            .into_tuple::<(String, String)>()
            .all(&self.0)
            .await?;
        let mut out = HashMap::<String, Vec<String>>::new();
        for (host, name) in links {
            out.entry(host).or_default().push(name);
        }
        Ok(out)
    }
    fn visible_nodes(a: &Actor) -> sea_orm::Select<Nodes> {
        let q = Nodes::find();
        if a.unrestricted() {
            return q;
        }
        let mut visible = Condition::any().add(N::Host.is_null());
        if a.can("hosts") {
            visible = visible.add(
                N::Host.in_subquery(
                    hosts::Entity::find()
                        .select_only()
                        .column(hosts::Column::Id)
                        .filter(hosts::Column::Grp.is_in(&a.groups))
                        .into_query(),
                ),
            );
        }
        q.filter(visible).filter(N::Grp.is_in(&a.groups))
    }
    pub async fn groups_of_nodes(&self, a: &Actor, after: &str) -> Result<Vec<String>> {
        Ok(Self::visible_nodes(a)
            .select_only()
            .column(N::Grp)
            .filter(N::Grp.gt(after))
            .distinct()
            .order_by_asc(N::Grp)
            .limit(500)
            .into_tuple()
            .all(&self.0)
            .await?)
    }
    pub async fn nodes(&self, a: &Actor, online_after: i64, after: i64) -> Result<V> {
        let rows = Self::visible_nodes(a)
            .filter(N::Id.gt(after))
            .order_by_asc(N::Id)
            .limit(500)
            .all(&self.0)
            .await?;
        Ok(V::Array(rows.into_iter().map(|n|json!({
        "id":n.id,"name":n.name,"address":n.address,"port":n.port,"grp":n.grp,"enabled":n.enabled,"machine":n.machine,
        "host":n.host,"service":n.service,"routes":n.routes,"ready":n.ready,"seen":n.seen,"synced":n.synced,"ack_at":n.ack_at,
        "kernel_running":n.kernel_running,"release_floor":n.release_floor,"protocol":"shadowsocks","revoked":n.revoked,"generation":n.generation,"online":n.enabled&&!n.revoked&&n.seen.is_some_and(|t|t>online_after)
    })).collect()))
    }
    pub async fn node(&self, id: i64) -> Result<Node> {
        Ok(Nodes::find_by_id(id)
            .lock_exclusive()
            .one(&self.0)
            .await?
            .ok_or(MISSING)?
            .into())
    }
    pub async fn known_nodes(&self, ids: &[i64]) -> Result<bool> {
        Ok(ids.is_empty()
            || Nodes::find()
                .filter(N::Id.is_in(ids.iter().copied()))
                .count(&self.0)
                .await?
                == ids.len() as u64)
    }
    pub async fn save_node(
        &self,
        id: Option<i64>,
        n: Node,
        secret: Option<String>,
        reset: bool,
    ) -> Result<i64> {
        let mut row = nodes::ActiveModel {
            name: Set(n.name),
            address: Set(n.address),
            port: Set(n.port),
            grp: Set(n.group),
            enabled: Set(n.enabled),
            machine: Set(n.machine),
            service: Set(n.service),
            routes: Set(n.routes),
            ..Default::default()
        };
        if reset || !matches!(row.enabled, Set(true)) {
            row.kernel_running = Set(None);
            row.seen = Set(None);
            row.applied_ids = Set(None);
            row.ack_at = Set(None);
        }
        if reset {
            let floor = releases::Entity::find()
                .select_only()
                .column(releases::Column::Id)
                .order_by_desc(releases::Column::Id)
                .into_tuple::<i64>()
                .one(&self.0)
                .await?
                .unwrap_or(0);
            row.release_floor = Set(floor);
            row.ready = Set(n.host.is_none());
        }
        row.host = Set(n.host);
        if let Some(id) = id {
            row.id = Set(id);
            Nodes::update(row).exec(&self.0).await?;
            Ok(id)
        } else {
            row.secret = Set(secret.ok_or(BAD)?);
            Ok(Nodes::insert(row).exec(&self.0).await?.last_insert_id)
        }
    }
    pub async fn servers(&self, identity: &NodeIdentity, apply: bool) -> Result<Vec<Server>> {
        let mut q = Nodes::find().select_only().columns([
            N::Id,
            N::Name,
            N::Port,
            N::Routes,
            N::Enabled,
            N::Ready,
            N::Grp,
            N::Seen,
            N::Synced,
            N::Generation,
        ]);
        if let Some(machine) = identity.machine {
            let m = machines::Entity::find_by_id(machine)
                .filter(machines::Column::Revoked.eq(false))
                .filter(machines::Column::Secret.eq(&identity.secret))
                .lock_shared()
                .one(&self.0)
                .await?
                .ok_or(AUTH)?;
            q = q.filter(N::Machine.eq(m.id));
            if let Some(g) = m.grp {
                q = q.filter(N::Grp.eq(g))
            }
        } else {
            ensure(identity.node.is_some(), AUTH)?;
            q = q.filter(N::Secret.eq(&identity.secret));
        }
        if let Some(id) = identity.node {
            q = q.filter(N::Id.eq(id))
        }
        let q = if apply {
            q.lock_exclusive()
        } else {
            q.lock_shared()
        };
        let rows = q
            .filter(N::Enabled.eq(true))
            .filter(N::Revoked.eq(false))
            .order_by_asc(N::Id)
            .limit(101)
            .into_tuple::<(
                i64,
                String,
                i32,
                V,
                bool,
                bool,
                String,
                Option<i64>,
                i64,
                i64,
            )>()
            .all(&self.0)
            .await?;
        ensure(rows.len() <= 100, DOWN)?;
        ensure(
            !rows.is_empty() || identity.machine.is_some() && identity.node.is_none(),
            AUTH,
        )?;
        Ok(rows
            .into_iter()
            .map(
                |(id, name, port, routes, enabled, ready, group, seen, synced, generation)| {
                    Server {
                        seen,
                        synced,
                        generation,
                        ready,
                        id,
                        name,
                        port,
                        routes,
                        enabled,
                        group,
                    }
                },
            )
            .collect())
    }
    pub async fn allowed_users(&self, ids: &[i64]) -> Result<HashMap<i64, Vec<V>>> {
        use entitlements::Column as E;
        if ids.is_empty() {
            return Ok(HashMap::new());
        }
        let rows = entitlements::Entity::find()
            .filter(E::Node.is_in(ids.iter().copied()))
            .order_by_asc(E::Subscription)
            .limit(50001)
            .all(&self.0)
            .await?;
        ensure(rows.len() <= 50000, DOWN)?;
        let mut out = HashMap::<i64, Vec<V>>::new();
        for r in rows {
            out.entry(r.node).or_default().push(
                json!({"id":r.subscription,"uuid":r.credential,"speed_limit":0,"device_limit":0}),
            );
        }
        Ok(out)
    }
    pub async fn applied(&self, id: i64, applied: Vec<i64>, running: bool) -> Result<()> {
        let values = nodes::ActiveModel {
            applied_ids: Set(Some(applied)),
            ack_at: Set(Some(now())),
            kernel_running: Set(Some(running)),
            ..Default::default()
        };
        saved(
            Nodes::update_many()
                .set(values)
                .filter(N::Id.eq(id))
                .exec(&self.0)
                .await?
                .rows_affected,
        )
    }
    pub async fn activate(&self, ids: &[i64]) -> Result<()> {
        self.0
            .execute(statement(
                include_str!("sql/activate.sql"),
                [now().into(), ids.to_vec().into()],
            ))
            .await?;
        Ok(())
    }
}
impl Store {
    // Read-only snapshots never upgrade a shared node lock. Coalesce contact times
    // and skip busy rows after the authorization transaction is closed.
    pub async fn contact(&self, servers: &[Server], synced: bool, age: i64) -> Result<()> {
        use sea_orm::sea_query::{LockBehavior, LockType};
        let at = now();
        let mut filter = Condition::any();
        for n in servers {
            if n.seen.is_none_or(|t| t <= at - age) || synced && n.synced <= at - age {
                filter = filter.add(
                    Condition::all()
                        .add(N::Id.eq(n.id))
                        .add(N::Generation.eq(n.generation)),
                );
            }
        }
        if filter.is_empty() {
            return Ok(());
        }
        let available = Nodes::find()
            .select_only()
            .column(N::Id)
            .filter(filter)
            .filter(N::Enabled.eq(true))
            .filter(N::Revoked.eq(false))
            .order_by_asc(N::Id)
            .lock_with_behavior(LockType::Update, LockBehavior::SkipLocked);
        let mut change = nodes::ActiveModel {
            seen: Set(Some(at)),
            ..Default::default()
        };
        if synced {
            change.synced = Set(at)
        }
        Nodes::update_many()
            .set(change)
            .filter(N::Id.in_subquery(available.into_query()))
            .exec(&self.0)
            .await?;
        Ok(())
    }
}
