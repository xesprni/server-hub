use super::*;
use hosts::{ActiveModel as Changes, Column as H, Entity as Hosts};
use instances::{Column as I, Entity as Instances};
use std::collections::HashMap;
impl From<hosts::Model> for Host {
    fn from(h: hosts::Model) -> Self {
        Self {
            id: h.id,
            grp: h.grp,
            rev: h.rev,
            registered: h.secret.is_some(),
            caps: h.caps,
            policy: h.policy,
            revoked: h.revoked,
            os: h.os,
            arch: h.arch,
            version: h.version,
            seen: h.seen,
            rules: h.rules,
            engines: h.engines,
            synced: h.synced,
            monitor_rev: h.monitor_rev,
            expires: h.expires,
        }
    }
}
impl From<instances::Model> for Instance {
    fn from(i: instances::Model) -> Self {
        Self {
            host: i.host,
            id: i.id,
            info: i.info,
            rev: i.rev,
            adopted: i.adopted,
        }
    }
}
impl Tx {
    pub async fn host(&self, key: &str) -> Result<Host> {
        Ok(Hosts::find_by_id(key)
            .lock_shared()
            .one(&self.0)
            .await?
            .ok_or(MISSING)?
            .into())
    }
    pub async fn fleet(&self, keys: &[String]) -> Result<HashMap<String, Host>> {
        let items = Hosts::find()
            .filter(H::Id.is_in(keys))
            .order_by_asc(H::Id)
            .lock_shared()
            .all(&self.0)
            .await?;
        Ok(items
            .into_iter()
            .map(|h| (h.id.clone(), h.into()))
            .collect())
    }
    fn visible_hosts(a: &Actor) -> sea_orm::Select<hosts::Entity> {
        let q = Hosts::find();
        if a.unrestricted() {
            q
        } else {
            q.filter(H::Grp.is_in(&a.groups))
        }
    }
    pub async fn hosts(&self, a: &Actor, after: &str) -> Result<Vec<Host>> {
        Ok(Self::visible_hosts(a)
            .filter(H::Id.gt(after))
            .order_by_asc(H::Id)
            .limit(500)
            .all(&self.0)
            .await?
            .into_iter()
            .map(Into::into)
            .collect())
    }
    pub async fn groups(&self, a: &Actor) -> Result<V> {
        let data = Self::visible_hosts(a)
            .select_only()
            .column(H::Grp)
            .column_as(H::Id.count(), "count")
            .group_by(H::Grp)
            .order_by_asc(H::Grp)
            .into_tuple::<(String, i64)>()
            .all(&self.0)
            .await?;
        Ok(V::Array(
            data.into_iter()
                .map(|(group, n)| json!({"group":group,"hosts":n}))
                .collect(),
        ))
    }
    pub async fn enroll(&self, key: &str, group: &str, hash: String, expires: i64) -> Result<()> {
        let change = Changes {
            id: Set(key.to_owned()),
            grp: Set(group.into()),
            enrollment: Set(Some(hash)),
            expires: Set(Some(expires)),
            ..Default::default()
        };
        let n = Hosts::insert(change)
            .on_conflict(
                OnConflict::column(H::Id)
                    .update_columns([H::Enrollment, H::Grp, H::Expires])
                    .action_and_where(
                        Expr::col((hosts::Entity, H::Revoked))
                            .eq(true)
                            .or(Expr::col((hosts::Entity, H::Secret)).is_null()),
                    )
                    .to_owned(),
            )
            .exec_without_returning(&self.0)
            .await?;
        ensure(n == 1, CONFLICT)
    }
    pub async fn register(&self, v: RegisteredAgent<'_>) -> Result<String> {
        let h = Changes {
            enrollment: Set(None),
            secret: Set(Some(v.control)),
            monitor: Set(Some(v.monitor)),
            policy: Set(v.caps.clone()),
            caps: Set(v.caps),
            revoked: Set(false),
            os: Set(Some(v.os.into())),
            arch: Set(Some(v.arch.into())),
            version: Set(Some(v.version.into())),
            seen: Set(Some(now())),
            ..Default::default()
        };
        let row = Hosts::update_many()
            .set(h)
            .col_expr(H::Rev, Expr::col(H::Rev).add(1))
            .col_expr(H::MonitorRev, Expr::col(H::MonitorRev).add(1))
            .filter(H::Enrollment.eq(v.enrollment))
            .filter(H::Expires.gt(now()))
            .exec_with_returning(&self.0)
            .await?
            .pop()
            .ok_or(AUTH)?;
        Ok(row.id)
    }
    pub async fn heartbeat(&self, secret: &str, version: Option<&str>) -> Result<Host> {
        let mut changes = Changes {
            seen: Set(Some(now())),
            ..Default::default()
        };
        if let Some(v) = version {
            changes.version = Set(Some(v.into()));
        }
        Ok(Hosts::update_many()
            .set(changes)
            .filter(H::Secret.eq(secret))
            .filter(H::Revoked.eq(false))
            .exec_with_returning(&self.0)
            .await?
            .pop()
            .ok_or(AUTH)?
            .into())
    }
    async fn revise(&self, key: &str, changes: Changes) -> Result<()> {
        saved(
            Hosts::update_many()
                .set(changes)
                .col_expr(H::Rev, Expr::col(H::Rev).add(1))
                .col_expr(H::MonitorRev, Expr::col(H::MonitorRev).add(1))
                .filter(H::Id.eq(key))
                .exec(&self.0)
                .await?
                .rows_affected,
        )?;
        self.invalidate("host", key).await?;
        self.cancel_host_parts(key).await?;
        Ok(())
    }
    pub async fn set_policy(
        &self,
        key: &str,
        policy: Vec<String>,
        caps: Option<Vec<String>>,
    ) -> Result<()> {
        let mut c = Changes {
            policy: Set(policy),
            ..Default::default()
        };
        if let Some(caps) = caps {
            c.caps = Set(caps);
        }
        self.revise(key, c).await
    }
    pub async fn set_rules(&self, key: &str, rules: V) -> Result<()> {
        saved(
            Hosts::update_many()
                .filter(H::Id.eq(key))
                .col_expr(H::Rules, Expr::value(rules))
                .col_expr(H::MonitorRev, Expr::col(H::MonitorRev).add(1))
                .exec(&self.0)
                .await?
                .rows_affected,
        )
    }
    pub async fn revoke(&self, key: &str) -> Result<()> {
        self.revise(
            key,
            Changes {
                revoked: Set(true),
                secret: Set(None),
                enrollment: Set(None),
                monitor: Set(None),
                seen: Set(None),
                policy: Set(vec![]),
                ..Default::default()
            },
        )
        .await
    }
    pub async fn reassign(&self, key: &str, group: &str) -> Result<()> {
        Hosts::find_by_id(key)
            .lock_exclusive()
            .one(&self.0)
            .await?
            .ok_or(MISSING)?;
        ensure(
            locks::Entity::find()
                .filter(locks::Column::Host.eq(key))
                .one(&self.0)
                .await?
                .is_none(),
            CONFLICT,
        )?;
        self.revise(
            key,
            Changes {
                grp: Set(group.into()),
                ..Default::default()
            },
        )
        .await
    }
    pub async fn instance(&self, host: &str, service: &str, write: bool) -> Result<Instance> {
        let q = Instances::find_by_id((host.to_owned(), service.to_owned()));
        Ok(if write {
            q.lock_exclusive()
        } else {
            q.lock_shared()
        }
        .one(&self.0)
        .await?
        .ok_or(MISSING)?
        .into())
    }
    pub async fn instances(&self, host: &str) -> Result<Vec<Instance>> {
        Ok(Instances::find()
            .filter(I::Host.eq(host))
            .order_by_asc(I::Id)
            .limit(500)
            .all(&self.0)
            .await?
            .into_iter()
            .map(Into::into)
            .collect())
    }
    pub async fn targets(
        &self,
        hosts: &[String],
        service: &str,
    ) -> Result<HashMap<String, Instance>> {
        let rows = Instances::find()
            .filter(I::Host.is_in(hosts))
            .filter(I::Id.eq(service))
            .order_by_asc(I::Host)
            .lock_shared()
            .all(&self.0)
            .await?;
        Ok(rows
            .into_iter()
            .map(|i| (i.host.clone(), i.into()))
            .collect())
    }
    pub async fn adopt(&self, host: &str, service: &str, value: bool) -> Result<()> {
        saved(
            Instances::update_many()
                .filter(I::Host.eq(host))
                .filter(I::Id.eq(service))
                .col_expr(I::Adopted, Expr::value(value))
                .col_expr(I::Rev, Expr::col(I::Rev).add(1))
                .exec(&self.0)
                .await?
                .rows_affected,
        )
    }
    pub async fn version(&self, i: &Instance, new: &V) -> Result<()> {
        let mut info = i.info.clone();
        info["version"] = new.clone();
        saved(
            Instances::update_many()
                .filter(I::Host.eq(&i.host))
                .filter(I::Id.eq(&i.id))
                .col_expr(I::Info, Expr::value(info))
                .exec(&self.0)
                .await?
                .rows_affected,
        )
    }
    pub async fn inventory(&self, key: &str, engines: V, items: &[V]) -> Result<()> {
        Hosts::update_many()
            .col_expr(H::Engines, Expr::value(engines.clone()))
            .filter(H::Id.eq(key))
            .exec(&self.0)
            .await?;
        // A single set-wise CAS. Revoke adoption and increment the revision only on drift.
        self.0
            .execute(statement(
                include_str!("sql/inventory.sql"),
                [key.into(), json!(items).into(), engines.into()],
            ))
            .await?;
        Ok(())
    }
}
