//! Read compatibility for the original, untouched native Mihomo seed.
//! An API-saved definition carries explicit fields (including accepted).
//! Never infer fallback intent from names or from a REJECT alone.
use super::groups;
use serde_json::{Value, json};
use std::sync::LazyLock;

static BEFORE: LazyLock<Value> = LazyLock::new(|| {
    let mut groups = groups::selectors(true);
    for g in &mut groups {
        if matches!(g["id"].as_str(), Some("All" | "Other")) {
            g["members"]
                .as_array_mut()
                .unwrap()
                .insert(0, json!({"kind":"builtin","value":"REJECT"}));
        }
    }
    Value::Array(groups)
});

/// Adapt a local copy only. No database write or seed replay.
pub fn project(spec: &mut Value) {
    let profile = &spec["distribution"]["profile"];
    if spec["client"] == "mihomo"
        && spec.get("accepted").is_none()
        && profile["source"] == "ServerHub/native"
        && profile["revision"] == "native-composition-3"
        && spec["proxyGroups"] == *BEFORE
    {
        spec["proxyGroups"] = Value::Array(groups::selectors(true));
    }
}

#[test]
fn only_the_exact_original_group_layout_is_adapted() {
    let current = super::plan::build(true, &super::plan::sample_ids());
    let mut original = current.clone();
    original["proxyGroups"] = BEFORE.clone();
    let mut user = original.clone();
    user["accepted"] = json!("");
    let before = user.clone();
    project(&mut user);
    assert_eq!(user, before);
    let mut edited = original.clone();
    edited["proxyGroups"][0]["name"] = json!("Custom");
    let before = edited.clone();
    project(&mut edited);
    assert_eq!(edited, before);
    project(&mut original);
    assert_eq!(original, current);
}
