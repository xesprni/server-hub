use super::*;
impl Tx {}
impl InstanceLocks for Tx {
    async fn locked(&self, host: &str, service: &str) -> Result<bool> {
        Ok(locks::Entity::find_by_id((host.into(), service.into()))
            .one(self.connection())
            .await?
            .is_some())
    }
    async fn owns(&self, rid: i64, host: &str, service: &str) -> Result<()> {
        ensure(
            locks::Entity::find_by_id((host.into(), service.into()))
                .filter(locks::Column::Release.eq(rid))
                .one(self.connection())
                .await?
                .is_some(),
            CONFLICT,
        )
    }
    async fn unlock(&self, rid: i64) -> Result<()> {
        locks::Entity::delete_many()
            .filter(locks::Column::Release.eq(rid))
            .exec(self.connection())
            .await?;
        Ok(())
    }
    async fn lock_instances(&self, rid: i64, service: &str, mut hosts: Vec<String>) -> Result<()> {
        hosts.sort();
        locks::Entity::insert_many(hosts.into_iter().map(|host| locks::ActiveModel {
            host: Set(host),
            service: Set(service.into()),
            release: Set(rid),
        }))
        .exec_without_returning(self.connection())
        .await?;
        Ok(())
    }
    async fn fence_instances(&self, targets: &[String], service: &str) -> Result<()> {
        // Serialize dispatch of a local write against lock acquisition on the same instances.
        instances::Entity::find()
            .filter(instances::Column::Host.is_in(targets))
            .filter(instances::Column::Id.eq(service))
            .order_by_asc(instances::Column::Host)
            .lock_exclusive()
            .all(self.connection())
            .await?;
        Ok(())
    }
}
