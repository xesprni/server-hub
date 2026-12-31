use super::*;
use sea_orm::ActiveModelTrait;
impl Tx {
    pub(in crate::routing) async fn routing_history(&self, source: i64, before: i64) -> Result<V> {
        let rows = history::Entity::find()
            .filter(history::Column::Source.eq(source))
            .filter(history::Column::Id.lt(before))
            .order_by_desc(history::Column::Id)
            .limit(50)
            .all(self.connection())
            .await?;
        Ok(V::Array(rows.into_iter().map(|r|json!({"id":r.id,"at":r.at,"actor":r.actor,"state":r.status,"sha":r.sha,"prior":r.prior,"details":r.details})).collect()))
    }
    pub(in crate::routing) async fn routing_start(
        &self,
        source: i64,
        actor: &str,
        prior: &str,
    ) -> Result<i64> {
        let entry = history::ActiveModel {
            actor: Set(actor.into()),
            source: Set(source),
            at: Set(now()),
            prior: Set(prior.into()),
            sha: Set(String::new()),
            status: Set("syncing".into()),
            details: Set(json!({})),
            ..Default::default()
        };
        Ok(history::Entity::insert(entry)
            .exec(self.connection())
            .await?
            .last_insert_id)
    }
    pub(in crate::routing) async fn routing_finish(
        &self,
        run: i64,
        status: &str,
        sha: &str,
        details: V,
    ) -> Result<()> {
        history::ActiveModel {
            id: Set(run),
            status: Set(status.into()),
            sha: Set(sha.into()),
            details: Set(details),
            ..Default::default()
        }
        .update(self.connection())
        .await?;
        Ok(())
    }
    pub(in crate::routing) async fn has_version(&self, source: i64, key: &str) -> Result<()> {
        ensure(
            history::Entity::find()
                .filter(history::Column::Source.eq(source))
                .filter(history::Column::Sha.eq(key))
                .one(self.connection())
                .await?
                .is_some(),
            MISSING,
        )
    }
    pub(in crate::routing) async fn routing_summary(&self, sha: &str) -> Result<V> {
        if sha.is_empty() {
            return Ok(json!({}));
        }
        let r = versions::Entity::find_by_id(sha)
            .one(self.connection())
            .await?
            .ok_or(MISSING)?;
        let mut info = r.summary;
        info["tree"] = json!(r.tree);
        Ok(info)
    }
    pub(in crate::routing) async fn save_snapshot(&self, s: Snapshot) -> Result<()> {
        self.serialize(&s.sha).await?;
        if let Some(prev) = versions::Entity::find_by_id(&s.sha)
            .one(self.connection())
            .await?
        {
            return ensure(prev.tree == s.tree, CONFLICT);
        }
        let row = versions::ActiveModel {
            sha: Set(s.sha.clone()),
            tree: Set(s.tree),
            created: Set(now()),
            summary: Set(s.summary),
        };
        versions::Entity::insert(row)
            .exec(self.connection())
            .await?;
        let mut rows = s.files.into_iter().map(|(p, f)| files::ActiveModel {
            sha: Set(s.sha.clone()),
            search: Set(p.to_lowercase()),
            path: Set(p),
            digest: Set(f.digest),
            entries: Set(f.entries),
            kind: Set(f.kind),
            format: Set(f.format),
            reason: Set(f.reason),
            client: Set(f.client),
            body: Set(f.body),
            payload: Set(f.payload),
        });
        while rows.len() != 0 {
            files::Entity::insert_many(rows.by_ref().take(150))
                .exec_without_returning(self.connection())
                .await?;
        }
        Ok(())
    }
}
