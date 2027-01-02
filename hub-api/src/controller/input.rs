use super::*;
pub(crate) fn credential(h: &HeaderMap) -> Result<String> {
    h.get("Authorization")
        .and_then(|h| h.to_str().ok())
        .and_then(|s| s.strip_prefix("Bearer "))
        .filter(|s| (32..=256).contains(&s.len()))
        .map(hash)
        .ok_or(AUTH)
}
pub(super) fn request(op: &str, path: Params, query: Params, body: Bytes) -> Result<V> {
    let mut v = if body.is_empty() {
        json!({})
    } else {
        serde_json::from_slice(&body).map_err(|_| BAD)?
    };
    ensure(v.is_object(), BAD)?;
    let mut query = query;
    if op == "commerce.products.announce" {
        // Only the PUT route may supply an announcement identity.
        v.as_object_mut().ok_or(BAD)?.remove("resource");
        query.remove("resource");
    }
    for (k, s) in query.into_iter().chain(path) {
        v[&k] = if matches!(
            k.as_str(),
            "task_id"
                | "part"
                | "release_id"
                | "sub_id"
                | "node_id"
                | "node_group_id"
                | "machine_id"
                | "before"
                | "from"
                | "until"
                | "subscription"
                | "node"
        ) || ((op.starts_with("source") || op.starts_with("routing"))
            && matches!(k.as_str(), "source_id" | "validation_id" | "plan_id"))
            || (matches!(
                op,
                "routingEdit" | "routingDelete" | "routingRotate" | "routingToggle"
            ) && matches!(k.as_str(), "plan_id" | "link_id"))
        {
            json!(s.parse::<i64>().map_err(|_| BAD)?)
        } else {
            json!(s)
        }
    }

    Ok(v)
}
pub(super) fn target(op: &str, v: &V) -> String {
    if op.starts_with("commerce.") {
        return v["resource"]
            .as_str()
            .and_then(|s| uuid::Uuid::parse_str(s).ok())
            .map(|id| id.to_string())
            .unwrap_or_default();
    }
    if op.starts_with("routing") || op.starts_with("source") {
        return [
            "expected",
            "validation",
            "validation_id",
            "source_id",
            "plan_id",
            "link_id",
            "plan",
            "subscription",
            "sha",
        ]
        .iter()
        .filter_map(|k| v.get(k))
        .filter_map(|x| {
            x.as_i64()
                .map(|n| n.to_string())
                .or_else(|| x.as_str().filter(|s| id(s)).map(str::to_owned))
        })
        .collect::<Vec<_>>()
        .join("/");
    }
    let mut target = [
        "host",
        "service",
        "name",
        "task_id",
        "release_id",
        "sub_id",
        "node_id",
        "node_group_id",
        "machine_id",
        "path",
    ]
    .iter()
    .filter_map(|k| v.get(k))
    .filter_map(|x| {
        x.as_i64()
            .map(|i| i.to_string())
            .or_else(|| x.as_str().filter(|s| id(s)).map(str::to_string))
    })
    .collect::<Vec<_>>()
    .join("/");
    if matches!(op, "file" | "task")
        && let Some(path) = v["args"]["path"]
            .as_str()
            .filter(|s| shared::files::relative_file(s))
    {
        target.push('/');
        target.push_str(path);
    }
    if let Some(tid) = v["transfer"].as_str().filter(|s| shared::digest(s)) {
        target.push_str(&format!("/transfer/{}", &tid[..12]));
    }

    target
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn path_wins_and_secrets_are_not_audited() {
        let path = Params::from([("host".into(), "test".into())]);
        let body = Bytes::from_static(
            br#"{"host":"other","args":{"path":"public/config","body":"hidden"}}"#,
        );
        let v = request("task", path, Params::new(), body).unwrap();
        assert_eq!(target("task", &v), "test/public/config");
    }
}
