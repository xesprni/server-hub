use super::*;
use command_keys as c;
impl Tx {
    pub async fn audit_list(&self, before: i64) -> Result<V> {
        Ok(V::Array(audit::Entity::find().filter(audit::Column::Id.lt(before)).order_by_desc(audit::Column::Id).limit(100).all(self.connection()).await?.into_iter().map(|r|json!({"id":r.id,"at":r.at,"action":r.action,"result":r.result,"actor":r.actor,"target":r.target,"request_id":r.request_id})).collect()))
    }
    pub async fn audit(&self, v: Audit<'_>) -> Result<()> {
        write_audit(self.connection(), v).await
    }
    pub async fn command(&self, key: &CommandKey<'_>) -> Result<Option<(String, String, V)>> {
        let row = c::Entity::find_by_id((key.actor.into(), key.op.into(), key.key_hash.clone()))
            .filter(c::Column::Expires.gt(now()))
            .one(self.connection())
            .await?;
        Ok(row.map(|r| (r.body_hash, r.grant_hash, r.result)))
    }
    pub async fn remember(&self, key: CommandKey<'_>, result: V, expires: i64) -> Result<()> {
        let record = c::ActiveModel {
            actor: Set(key.actor.into()),
            operation: Set(key.op.into()),
            key_hash: Set(key.key_hash),
            body_hash: Set(key.body_hash),
            grant_hash: Set(key.grant_hash),
            result: Set(result),
            expires: Set(expires),
        };
        c::Entity::insert(record)
            .on_conflict(
                OnConflict::columns([c::Column::Actor, c::Column::Operation, c::Column::KeyHash])
                    .update_columns([
                        c::Column::Result,
                        c::Column::Expires,
                        c::Column::GrantHash,
                        c::Column::BodyHash,
                    ])
                    .to_owned(),
            )
            .exec_without_returning(self.connection())
            .await?;
        Ok(())
    }
}
pub(super) async fn write_audit(db: &impl ConnectionTrait, v: Audit<'_>) -> Result<()> {
    audit::Entity::insert(audit::ActiveModel {
        actor: Set(v.actor.into()),
        action: Set(v.action.into()),
        target: Set(v.target.into()),
        result: Set(v.result),
        request_id: Set(v.request_id.map(str::to_owned)),
        ..Default::default()
    })
    .exec_without_returning(db)
    .await?;
    Ok(())
}
impl Store {
    pub async fn audit(&self, entry: Audit<'_>) -> Result<()> {
        write_audit(self.connection(), entry).await
    }
}

impl Store {
    pub async fn prune_commands(&self, at: i64) -> Result<()> {
        command_keys::Entity::delete_many()
            .filter(command_keys::Column::Expires.lte(at))
            .exec(self.connection())
            .await?;
        Ok(())
    }
}
