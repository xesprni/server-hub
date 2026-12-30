use hub_api::*;

pub async fn report(db: Db<'_>, id: i64, v: &V, legacy: bool) -> Result<V> {
    let mut values = if legacy {
        v.clone()
    } else {
        v["traffic"].clone()
    };
    if values.is_null() {
        return Ok(json!({"ok":true}));
    }
    let changes = values.as_object_mut().ok_or(BAD)?;
    if legacy {
        for k in ["token", "node_type", "node_id", "event", "at"] {
            changes.remove(k);
        }
    }
    ensure(changes.len() <= 5000, BAD)?;
    let event = v["event"].as_str();
    if let Some(k) = event {
        ensure(shared::id(k), BAD)?
    }
    let at = v["at"].as_i64().unwrap_or_else(now);
    ensure((0..=now() + 30).contains(&at), BAD)?;
    let digest = hash(json!([changes, v["at"]]).to_string());
    let r = sqlx::query(
        "insert into reports(node,event,at,received,digest) values($1,$2,$3,$4,$5) on
             conflict(node,event) do update set event=$2 returning id,digest,(xmax=0) fresh",
    )
    .bind(id)
    .bind(event)
    .bind(at)
    .bind(now())
    .bind(&digest)
    .fetch_one(&mut *db)
    .await?;
    ensure(r.get::<&str, _>("digest") == digest, CONFLICT)?;
    let report = r.get::<i64, _>("id");
    if r.get::<bool, _>("fresh") {
        let mut ids = vec![];
        let mut up = vec![];
        let mut down = vec![];
        for (k, amounts) in changes {
            let sub = k.parse::<i64>().map_err(|_| BAD)?;
            let n = |i: usize| {
                amounts[i]
                    .as_i64()
                    .filter(|n| (0..=1 << 50).contains(n))
                    .ok_or(BAD)
            };
            ids.push(sub);
            up.push(n(0)?);
            down.push(n(1)?);
        }
        let affected = sqlx::query(
            "insert into usage select $1,t.id,t.up,t.down from
             unnest($2::bigint[],$3::bigint[],$4::bigint[]) t(id,up,down) join subscriptions s on
             t.id=s.id join nodes n on n.id=$5 and (n.id=any(s.nodes) or n.grp=any(s.groups))",
        )
        .bind(report)
        .bind(&ids)
        .bind(up)
        .bind(down)
        .bind(id)
        .execute(db)
        .await?
        .rows_affected();
        ensure(affected == ids.len() as u64, DENY)?
    }
    Ok(json!({"report":report,"duplicate":!r.get::<bool,_>("fresh"),"unkeyed":event.is_none()}))
}
