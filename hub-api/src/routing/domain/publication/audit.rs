//! Opt-in validation against the pinned MIT community tree and public feeds.
use super::*;
use std::{
    fs,
    path::{Path, PathBuf},
};

fn root(key: &str) -> PathBuf {
    PathBuf::from(std::env::var_os(key).expect("provide unpacked input directories"))
}
fn read(path: &Path) -> String {
    fs::read_to_string(path).unwrap()
}
fn inputs(source: &Path, adapter: &str, change: bool) -> Snapshot {
    let origin=Origin::parse(&json!({"repo":"example/native","adapter":adapter,"reference":"main","path":"data","compose":true})).unwrap();
    let mut files = BTreeMap::new();
    let mut todo = vec![source.to_owned()];
    while let Some(dir) = todo.pop() {
        for item in fs::read_dir(dir).unwrap() {
            let path = item.unwrap().path();
            if path.is_dir() {
                todo.push(path);
                continue;
            }
            let name = path.strip_prefix(source).unwrap().to_str().unwrap();
            if origin.accepts(name) {
                files.insert(name.to_owned(), read(&path));
            }
        }
    }
    if change {
        for (n, name) in shared::routing::plan::sites().iter().enumerate() {
            let base = name.split('@').next().unwrap();
            files
                .get_mut(base)
                .unwrap()
                .push_str(&format!("\nfull:site-{n}.example @cn\n"));
        }
        for key in ["anthropic", "openai", "ibkr", "longbridge"] {
            let text = files.get_mut(key).unwrap();
            text.push_str("\nfull:probe.example\nfull:probe.example\nfull:hidden.example @ads\n");
        }
    }
    native::validate(
        &origin,
        "a".repeat(40),
        "b".repeat(40),
        "example".into(),
        files,
    )
    .unwrap()
}

#[test]
#[ignore = "provide the community data and separate direct feed fixtures"]
fn native_closure() {
    use shared::routing::{plan, registry};
    let v2 = inputs(&root("ROUTING_COMMUNITY").join("data"), "v2fly", false);
    assert_eq!(v2.files.len(), 3183);
    assert_eq!(v2.summary["counts"]["collectionIncludes"], 1624);
    let ids = plan::sample_ids();
    let mut native = BTreeMap::new();
    for [_, repo, _, path, adapter, _, mode] in registry::SOURCES.iter().skip(1) {
        assert_eq!(mode, "open");
        let raw = read(&root("ROUTING_AUDIT_INPUTS").join(repo).join(path));
        native.insert(
            path.clone(),
            feeds::convert(adapter, &raw).unwrap().join("\n"),
        );
    }
    for mi in [true, false] {
        let spec = Spec::parse(&plan::build(mi, &ids)).unwrap();
        let mut rows = BTreeMap::new();
        let mut addresses = BTreeMap::new();
        let all = providers(&spec, &[]).unwrap();
        assert_eq!(all.len(), if mi { 79 } else { 47 });
        for b in all {
            let mut payload = String::new();
            let mut seen = BTreeSet::new();
            for item in b.parts() {
                let data = if item.source == ids["data"] {
                    &v2.files[item.physical].payload
                } else {
                    &native[item.physical]
                };
                if item.inline {
                    addresses.insert(
                        b.path.to_owned(),
                        data.lines().map(str::to_owned).collect::<Vec<_>>(),
                    );
                    continue;
                }
                for line in data.lines() {
                    if !b.merged() || seen.insert(line) {
                        payload += line;
                        payload.push('\n');
                    }
                }
            }
            let input = Input {
                source: b.source,
                commit: String::new(),
                name: b.alias.into(),
                version: String::new(),
                payload,
            };
            let lines = input
                .lines(&spec, b.path, b.dns, &mut 0)
                .unwrap_or_else(|_| panic!("bad conversion {}", b.alias));
            assert!(!lines.is_empty());
            assert!(!lines.iter().any(|r| r.contains("IP-ASN,")));
            if b.alias.ends_with("site-cn") {
                assert!(lines.len() > 100000);
                assert!(!lines.iter().any(|r| r.ends_with("browserleaks.com")));
            }
            if b.alias.starts_with("ip-") {
                assert!(lines.iter().all(|r| r.starts_with("IP-")))
            }
            println!("{} {} {}", spec.client, b.alias, lines.len());
            rows.insert(b.alias.into(), input);
        }
        assert_eq!(addresses.len(), 2);
        let inline = addresses.values().map(Vec::len).sum::<usize>();
        let result = compile(
            &spec,
            Inputs {
                addresses,
                rows,
                pending: vec![],
            },
        )
        .unwrap();
        let rules = result.report["policy"]["rules"].as_array().unwrap();
        assert_eq!(rules.len(), inline + if mi { 100 } else { 91 });
    }
    let changed = inputs(&root("ROUTING_COMMUNITY").join("data"), "v2fly", true);
    for (n, name) in plan::sites().iter().enumerate() {
        let path = format!("local/sites/{name}");
        let rule = format!("DOMAIN,site-{n}.example");
        assert!(!v2.files[&path].payload.contains(&rule));
        assert!(changed.files[&path].payload.contains(&rule));
    }
    for name in ["claude", "openai", "category-finance", "ai"] {
        let text = &changed.files[&format!("local/routing/{name}")].payload;
        assert!(text.contains("probe.example") && !text.contains("hidden.example"));
    }
}
