use super::*;
use hosts::{Column as H, Entity as Hosts};
use instances::{Column as I, Entity as Instances};
use std::collections::HashMap;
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
    pub async fn instances(&self, host: &str, after: &str) -> Result<Vec<Instance>> {
        Ok(Instances::find()
            .filter(I::Host.eq(host))
            .filter(I::Id.gt(after))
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
        )?;
        self.cancel_stale_parts(host).await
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
        self.cancel_stale_parts(key).await
    }
}
