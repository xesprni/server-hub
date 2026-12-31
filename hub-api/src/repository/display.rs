use super::*;
use display_grants::{ActiveModel, Column, Entity};
impl Tx {
    pub async fn displays(&self) -> Result<V> {
        Ok(V::Array(
            Entity::find()
                .order_by_asc(Column::Name)
                .all(&self.0)
                .await?
                .into_iter()
                .map(|r| json!({"name":r.name,"groups":r.groups,"expires":r.expires}))
                .collect(),
        ))
    }
    pub async fn grant_display(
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
        .exec(&self.0)
        .await?;
        Ok(())
    }
    pub async fn revoke_displays(&self) -> Result<u64> {
        Ok(Entity::delete_many().exec(&self.0).await?.rows_affected)
    }
    pub async fn revoke_display(&self, name: &str) -> Result<()> {
        saved(
            Entity::delete_by_id(name)
                .exec(&self.0)
                .await?
                .rows_affected,
        )
    }
    pub async fn display_groups(&self, digest: &str) -> Result<Vec<String>> {
        Ok(Entity::find()
            .filter(Column::Digest.eq(digest))
            .filter(Column::Expires.gt(now()))
            .lock_shared()
            .one(&self.0)
            .await?
            .ok_or(AUTH)?
            .groups)
    }
}
