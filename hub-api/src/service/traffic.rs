use super::*;
pub(super) async fn list(tx: &Tx, a: &Actor, op: &str, v: &V) -> Result<V> {
    a.require("traffic")?;
    if op == "quotaEvents" {
        return tx.quota_events().await;
    }
    tx.traffic(
        v["subscription"].as_i64(),
        v["node"].as_i64(),
        v["from"].as_i64().unwrap_or(0),
        v["until"].as_i64().unwrap_or(i64::MAX),
    )
    .await
}
fn parse(input: &V) -> Result<Vec<Usage>> {
    let changes = input.as_object().ok_or(BAD)?;
    ensure(changes.len() <= 5000, BAD)?;
    changes
        .iter()
        .map(|(s, v)| {
            let subscription = s.parse::<i64>().map_err(|_| BAD)?;
            ensure(
                subscription > 0
                    && subscription.to_string() == *s
                    && v.as_array().is_some_and(|a| a.len() == 2),
                BAD,
            )?;
            let n = |idx: usize| {
                v[idx]
                    .as_i64()
                    .filter(|v| (0..=1 << 50).contains(v))
                    .ok_or(BAD)
            };
            Ok(Usage {
                subscription,
                up: n(0)?,
                down: n(1)?,
            })
        })
        .collect()
}
pub(super) async fn report(tx: &Tx, node: &Server, v: &V, legacy: bool) -> Result<V> {
    let mut data = if legacy {
        v.clone()
    } else {
        v["traffic"].clone()
    };
    if data.is_null() {
        return Ok(json!({"ok":true}));
    }
    if legacy {
        let obj = data.as_object_mut().ok_or(BAD)?;
        for k in ["token", "node_type", "node_id", "event", "at"] {
            obj.remove(k);
        }
    }
    let entries = parse(&data)?;
    let event = v["event"].as_str();
    if let Some(k) = event {
        ensure(id(k), BAD)?
    }
    let at = v["at"].as_i64().unwrap_or_else(now);
    ensure((0..=now() + 30).contains(&at), BAD)?;
    let digest = hash(json!([data, v["at"]]).to_string());
    let (report, fresh) = tx.remember_report(node.id, event, at, digest).await?;
    if fresh && !entries.is_empty() {
        let ids = entries.iter().map(|r| r.subscription).collect::<Vec<_>>();
        let grants = tx.billing_grants(&ids).await?;
        ensure(grants.len() == entries.len(), DENY)?;
        let mut metered = vec![];
        for (sub, nodes, groups, quota) in grants {
            ensure(
                nodes.contains(&node.id) || groups.contains(&node.group),
                DENY,
            )?;
            if quota > 0 {
                metered.push(sub)
            }
        }
        tx.charge(report, entries, metered).await?;
    }
    Ok(json!({"report":report,"duplicate":!fresh,"unkeyed":event.is_none()}))
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn reject_alias_and_negative() {
        assert!(parse(&json!({"01":[1,2]})).is_err());
        assert!(parse(&json!({"1":[1,-2]})).is_err());
        assert_eq!(parse(&json!({"1":[1,2],"2":[1,2]})).unwrap().len(), 2)
    }
}
