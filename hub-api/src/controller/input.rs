use super::*;
pub(super) fn credential(h: &HeaderMap) -> Result<String> {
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
    for (k, s) in query.into_iter().chain(path) {
        v[&k] = if matches!(
            k.as_str(),
            "task_id"
                | "part"
                | "release_id"
                | "sub_id"
                | "node_id"
                | "machine_id"
                | "before"
                | "from"
                | "until"
                | "subscription"
                | "node"
        ) {
            json!(s.parse::<i64>().map_err(|_| BAD)?)
        } else {
            json!(s)
        }
    }

    if op == "grant" {
        ensure(
            v.get("scope").is_none_or(V::is_string) && v.get("enabled").is_none_or(V::is_boolean),
            BAD,
        )?;
    }
    if op == "artifact" {
        ensure(
            v.as_object().is_some_and(|o| {
                o.keys().all(|k| {
                    matches!(
                        k.as_str(),
                        "service"
                            | "environment"
                            | "version"
                            | "config"
                            | "digest"
                            | "event"
                            | "os"
                            | "arch"
                            | "kind"
                            | "compatible"
                    )
                })
            }),
            BAD,
        )?;
    }
    if op == "configure" {
        ensure(
            v.as_object().is_some_and(|o| {
                o.keys().all(|k| {
                    matches!(
                        k.as_str(),
                        "service"
                            | "environment"
                            | "hosts"
                            | "mode"
                            | "strategy"
                            | "grace"
                            | "timeout"
                    )
                })
            }),
            BAD,
        )?;
    }
    Ok(v)
}
pub(super) fn target(op: &str, v: &V) -> String {
    let mut target = [
        "host",
        "service",
        "name",
        "task_id",
        "release_id",
        "sub_id",
        "node_id",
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
            .filter(|s| shared::relative_file(s))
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
        assert!(
            request(
                "artifact",
                Params::new(),
                Params::new(),
                Bytes::from_static(br#"{"password":"secret"}"#)
            )
            .is_err()
        );
    }
}
