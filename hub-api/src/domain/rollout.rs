use super::*;
pub fn target_names(plan: &V) -> Result<Vec<String>> {
    plan["targets"]
        .as_array()
        .ok_or(BAD)?
        .iter()
        .map(|v| key(v, "host").map(str::to_owned))
        .collect()
}
pub fn validate_targets(hosts: &[String]) -> Result<()> {
    ensure(
        !hosts.is_empty()
            && hosts.len() == hosts.iter().collect::<std::collections::HashSet<_>>().len(),
        BAD,
    )
}
pub fn approval_state(action: &str, plan: &V, approvals: &V) -> &'static str {
    if action == "reject" {
        "rejected"
    } else if (plan["exception"] == true && approvals["exception"].is_null())
        || (plan["settings"]["mode"] == "approval" && approvals["approve"].is_null())
    {
        "pending"
    } else {
        "running"
    }
}
pub fn is_healthy(out: &V, expected: &V) -> bool {
    out["ok"] == true && out["data"]["version"] == *expected && out["data"]["healthy"] == true
}
pub fn next(
    strategy: &str,
    ok: bool,
    back: bool,
    index: i32,
    count: i32,
) -> (&'static str, i32, bool) {
    if back {
        if !ok {
            return ("blocked", index, true);
        }
        match strategy {
            "all" if index > 0 => ("running", index - 1, true),
            "all" => ("reverted", 0, true),
            "continue" => {
                if index + 1 == count {
                    ("partial", index, false)
                } else {
                    ("running", index + 1, false)
                }
            }
            _ => ("paused", index, false),
        }
    } else if ok {
        if index + 1 == count {
            ("success", index, false)
        } else {
            ("running", index + 1, false)
        }
    } else if strategy == "manual" {
        ("paused", index, false)
    } else {
        ("running", index, true)
    }
}

/// Derive the effective outcome per target, not the existence of an earlier failed attempt.
fn last<'a>(history: &'a [V], host: &str) -> Option<&'a V> {
    history
        .iter()
        .rev()
        .find(|r| r["host"] == host && (r["ok"].is_boolean() || r["verified"] == true))
}
/// Only a verified observation of the previous version or a successful rollback
/// retires a possible side effect. An unchanged attempt says nothing about prior attempts.
pub fn changed(history: &[V], host: &str) -> bool {
    let mut dirty = false;
    for entry in history.iter().filter(|e| e["host"] == host) {
        if entry["verified"] == true {
            dirty = entry["changed"] != false;
        } else if entry["rollback"] == true && entry["ok"] == true {
            dirty = false
        } else if entry["changed"] == true
            || entry["ok"].is_boolean() && entry["unchanged"] != true && entry["changed"] != false
        {
            dirty = true
        }
    }
    dirty
}
pub fn changed_target(plan: &V, history: &[V], index: i32) -> Result<Option<i32>> {
    for i in (0..=index).rev() {
        if changed(history, key(&plan["targets"][i as usize], "host")?) {
            return Ok(Some(i));
        }
    }
    Ok(None)
}
pub fn interrupted_state(op: &str, sent: bool) -> &'static str {
    if sent || op == "release_check" {
        "unknown"
    } else if op == "rollback" {
        "blocked"
    } else {
        "paused"
    }
}
pub fn all_prior_succeeded(plan: &V, history: &[V], index: i32) -> Result<bool> {
    for i in 0..index {
        let host = key(&plan["targets"][i as usize], "host")?;
        if !last(history, host).is_some_and(|r| {
            r["ok"] == true && r["rollback"] != true
                || r["verified"] == true && r["changed"] == true
        }) {
            return Ok(false);
        }
    }
    Ok(true)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn independent_approvals() {
        let plan = json!({"exception":true,"settings":{"mode":"approval"}});
        assert_eq!(
            approval_state("approve", &plan, &json!({"approve":{}})),
            "pending"
        );
        assert_eq!(
            approval_state("exception", &plan, &json!({"approve":{},"exception":{}})),
            "running"
        );
        assert_eq!(approval_state("reject", &plan, &json!({})), "rejected");
    }
    #[test]
    fn guarded_health() {
        let result = json!({"ok":true,"data":{"version":"new","healthy":true}});
        assert!(is_healthy(&result, &json!("new")));
        assert!(!is_healthy(&result, &json!("old")));
        assert!(!is_healthy(&json!({"ok":true}), &json!("new")));
    }
    #[test]
    fn strategies() {
        for s in ["pause", "all", "continue", "manual"] {
            let mut r = next(s, true, false, 0, 3);
            assert_eq!(r, ("running", 1, false));
            r = next(s, false, false, 1, 3);
            if s == "manual" {
                assert_eq!(r, ("paused", 1, false));
                continue;
            }
            assert!(r.2);
            assert_eq!(
                next(s, true, true, 1, 3),
                match s {
                    "pause" => ("paused", 1, false),
                    "all" => ("running", 0, true),
                    _ => ("running", 2, false),
                }
            );
            assert_eq!(next(s, false, true, 1, 3).0, "blocked");
        }
    }
}

#[cfg(test)]
mod history_tests {
    use super::*;
    #[test]
    fn unchanged_does_not_reset_prior_state() {
        let mut events = vec![
            json!({"host":"one","ok":false,"changed":true}),
            json!({"host":"one","ok":false,"unchanged":true,"changed":false}),
        ];
        assert!(changed(&events, "one"));
        assert_eq!(
            changed_target(&json!({"targets":[{"host":"one"}]}), &events, 0).unwrap(),
            Some(0)
        );
        events.push(json!({"host":"one","ok":true,"rollback":true}));
        assert!(!changed(&events, "one"));
        events.push(json!({"host":"one","verified":true,"changed":true}));
        assert!(changed(&events, "one"));
        events.push(json!({"host":"one","verified":true,"changed":false}));
        assert!(!changed(&events, "one"));
        assert_eq!(interrupted_state("rollback", false), "blocked");
        assert_eq!(interrupted_state("rollback", true), "unknown");
    }
}
