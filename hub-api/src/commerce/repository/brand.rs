use super::*;
use entity::{brand_versions as b, publications as p};
pub(in crate::commerce) async fn brand(tx: &Tx) -> Result<V> {
    let publications = p::Entity::find()
        .order_by_desc(p::Column::Revision)
        .limit(100)
        .all(tx.connection())
        .await?;
    let rev = publications.first().ok_or(DOWN)?.revision;
    let mut ids: Vec<_> = publications.iter().map(|m| m.version_id).collect();
    ids.dedup();
    let rows = b::Entity::find()
        .filter(
            Condition::any()
                .add(b::Column::Id.is_in(ids))
                .add(b::Column::Expected.eq(rev)),
        )
        .order_by_desc(b::Column::CreatedAt)
        .all(tx.connection())
        .await?;
    let versions:Vec<_>=rows.into_iter().map(|r|json!({
        "id":r.id,"config":r.config,"author":r.author,"expected":r.expected,"at":r.created_at
    })).collect();
    let history: Vec<_> = publications
        .into_iter()
        .map(|p| {
            json!({
                "id":p.version_id,"revision":p.revision,"publisher":p.publisher,
                "at":p.published_at,"rollback":p.rollback_from
            })
        })
        .collect();
    Ok(json!({"versions":versions,"history":history,"revision":rev}))
}
pub(in crate::commerce) async fn expect(tx: &Tx, expected: i64) -> Result<()> {
    tx.serialize("portal:publication").await?;
    let r = p::Entity::find()
        .order_by_desc(p::Column::Revision)
        .one(tx.connection())
        .await?
        .ok_or(DOWN)?;
    ensure(r.revision == expected, CONFLICT)
}
pub(in crate::commerce) async fn draft(tx: &Tx, a: &Actor, expected: i64, config: V) -> Result<V> {
    let id = Uuid::new_v4();
    b::Entity::insert(b::ActiveModel {
        id: Set(id),
        expected: Set(expected),
        config: Set(config),
        author: Set(a.name.clone()),
        ..Default::default()
    })
    .exec(tx.connection())
    .await?;
    Ok(json!({"id":id,"expected":expected}))
}
pub(in crate::commerce) async fn publish(
    tx: &Tx,
    a: &Actor,
    expected: i64,
    id: Uuid,
    rollback: Option<i64>,
) -> Result<V> {
    let version = b::Entity::find_by_id(id)
        .one(tx.connection())
        .await?
        .ok_or(MISSING)?;
    if let Some(old) = rollback {
        let target = p::Entity::find_by_id(old)
            .one(tx.connection())
            .await?
            .ok_or(MISSING)?;
        ensure(old < expected && target.version_id == id, BAD)?;
    } else {
        ensure(version.author != a.name, DENY)?;
        ensure(version.expected == expected, CONFLICT)?;
    }
    let revision = expected + 1;
    p::Entity::insert(p::ActiveModel {
        revision: Set(revision),
        version_id: Set(id),
        publisher: Set(a.name.clone()),
        rollback_from: Set(rollback),
        ..Default::default()
    })
    .exec(tx.connection())
    .await?;
    Ok(json!({"id":id,"revision":revision}))
}
