use super::*;
use entity::nodes::{Column as N, Entity as Nodes};
use machines::{Column as M, Entity as Machines};

impl NodeCredentials for Tx {
    async fn machine(&self, digest: String, owner: &str, grp: Option<&str>) -> Result<i64> {
        Ok(Machines::insert(machines::ActiveModel {
            secret: Set(digest),
            owner: Set(Some(owner.to_owned())),
            grp: Set(grp.map(str::to_owned)),
            ..Default::default()
        })
        .exec(self.connection())
        .await?
        .last_insert_id)
    }
    async fn machines(&self, a: &Actor, after: i64) -> Result<V> {
        let mut q = Machines::find().filter(M::Id.gt(after));
        if !a.unrestricted() {
            q = q
                .filter(M::Owner.eq(&a.name))
                .filter(M::Grp.is_in(&a.groups))
        }
        Ok(V::Array(q.order_by_asc(M::Id).limit(500).all(self.connection()).await?.into_iter().map(|m|json!({"id":m.id,"owner":m.owner,"grp":m.grp,"revoked":m.revoked,"generation":m.generation})).collect()))
    }
    async fn owns_machine(
        &self,
        a: &Actor,
        id: i64,
        bind: Option<&str>,
        rotate: bool,
    ) -> Result<()> {
        let q = Machines::find_by_id(id);
        let m = if rotate {
            q.lock_exclusive()
        } else {
            q.lock_shared()
        }
        .one(self.connection())
        .await?
        .ok_or(MISSING)?;
        if !a.unrestricted() {
            ensure(m.owner.as_ref() == Some(&a.name), DENY)?;
            a.group(m.grp.as_deref().ok_or(DENY)?)?;
        }
        if let Some(g) = bind {
            ensure(!m.revoked && m.grp.as_deref().is_none_or(|v| v == g), DENY)?;
        }
        Ok(())
    }
    async fn machine_key(&self, id: i64, digest: String, revoked: bool) -> Result<()> {
        saved(
            Machines::update_many()
                .filter(M::Id.eq(id))
                .col_expr(M::Secret, Expr::value(digest))
                .col_expr(M::Revoked, Expr::value(revoked))
                .col_expr(M::Generation, Expr::col(M::Generation).add(1))
                .exec(self.connection())
                .await?
                .rows_affected,
        )
    }
    async fn node_key(&self, id: i64, digest: String, revoked: bool) -> Result<()> {
        let mut updates = nodes::ActiveModel {
            secret: Set(digest),
            revoked: Set(revoked),
            seen: Set(None),
            applied_ids: Set(None),
            ack_at: Set(None),
            kernel_running: Set(None),
            ..Default::default()
        };
        if revoked {
            updates.enabled = Set(false)
        }
        saved(
            Nodes::update_many()
                .filter(N::Id.eq(id))
                .set(updates)
                .col_expr(N::Generation, Expr::col(N::Generation).add(1))
                .exec(self.connection())
                .await?
                .rows_affected,
        )
    }
}
