use super::*;
use display_grants::{ActiveModel, Column, Entity};
impl Tx {
    pub(in crate::display) async fn displays(&self) -> Result<V> {
        Ok(V::Array(
            Entity::find()
                .order_by_asc(Column::Name)
                .all(self.connection())
                .await?
                .into_iter()
                .map(|r| json!({"name":r.name,"groups":r.groups,"expires":r.expires}))
                .collect(),
        ))
    }
    pub(in crate::display) async fn grant_display(
        &self,
        name: String,
        digest: String,
        groups: Vec<String>,
        expires: i64,
    ) -> Result<()> {
        Entity::insert(ActiveModel {
            name: Set(name),
            digest: Set(digest),
            groups: Set(groups),
            expires: Set(expires),
        })
        .on_conflict(
            OnConflict::column(Column::Name)
                .update_columns([Column::Digest, Column::Groups, Column::Expires])
                .to_owned(),
        )
        .exec(self.connection())
        .await?;
        Ok(())
    }
    pub(in crate::display) async fn revoke_displays(&self) -> Result<u64> {
        Ok(Entity::delete_many()
            .exec(self.connection())
            .await?
            .rows_affected)
    }
    pub(in crate::display) async fn revoke_display(&self, name: &str) -> Result<()> {
        saved(
            Entity::delete_by_id(name)
                .exec(self.connection())
                .await?
                .rows_affected,
        )
    }
    pub(in crate::display) async fn display_groups(&self, digest: &str) -> Result<Vec<String>> {
        Ok(Entity::find()
            .filter(Column::Digest.eq(digest))
            .filter(Column::Expires.gt(now()))
            .lock_shared()
            .one(self.connection())
            .await?
            .ok_or(AUTH)?
            .groups)
    }
}
