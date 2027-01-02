//! The physical entry files for a local projection. The origin's include
//! graph is evaluated by the native importer, not a second copy of its data.
use shared::routing::LIBRARY;
use std::collections::BTreeSet;

fn roots(key: &str, files: &mut BTreeSet<String>) {
    if let Some(recipe) = LIBRARY.services.iter().find(|r| r.key == key) {
        if !recipe.base.is_empty() {
            files.insert(recipe.base.clone());
        }
    } else if let Some(group) = LIBRARY.collections.iter().find(|g| g.key == key) {
        if key == "category-finance" {
            files.insert(key.into());
        }
        for member in &group.members {
            roots(member, files);
        }
    } else {
        files.insert(key.into());
    }
}

pub(super) fn entries(path: &str) -> BTreeSet<String> {
    let mut files = BTreeSet::new();
    if let Some(key) = path.strip_prefix("local/sites/") {
        files.insert(key.split('@').next().unwrap().to_owned());
    } else if let Some(("services" | "groups" | "routing", key)) =
        path.strip_prefix("local/").and_then(|s| s.split_once('/'))
    {
        roots(key, &mut files);
    } else if !path.contains('/') {
        files.insert(path.to_owned());
    }
    files
}

#[test]
fn compiled_sites_and_services() {
    let names = |path| entries(path).into_iter().collect::<Vec<_>>();
    assert_eq!(names("local/sites/steam@cn"), ["steam"]);
    assert_eq!(names("local/routing/claude"), ["anthropic"]);
    assert!(entries("local/routing/ai").contains("google-gemini"));
    assert_eq!(
        names("local/routing/category-finance"),
        ["category-finance"]
    );
    assert!(entries("local/groups/finance-proxy").contains("futu"));
    assert!(entries("local/services/bbae").is_empty());
}
