use super::*;

fn source(root: &str, adapter: &str) -> Source {
    Source {
        origin: domain::Origin::parse(&json!({
            "repo":"MetaCubeX/meta-rules-dat","path":root,"adapter":adapter,"reference":"main"
        }))
        .unwrap(),
        snapshot_date: "2025-02-03".into(),
        snapshot_commit: "a".repeat(40),
        id: 1,
        actor: String::new(),
        name: String::new(),
        group: String::new(),
        revision: 1,
        draft: false,
        deleted: false,
        enabled: true,
        active: String::new(),
        checked: 0,
        synced: 0,
        hours: 0,
        running: 0,
        started: 0,
        error: String::new(),
    }
}

#[test]
fn encodings_keep_the_physical_path_and_file_specific_terms() {
    let classical = source("geo", "classical");
    let meta = source("geo", "meta");
    let cases: &[(&str, &[&str])] = &[
        ("geosite/classical/cn", &[GPL, V2, CUSTOM, BLACK]),
        ("geosite/classical/microsoft", &[GPL, V2, CUSTOM, BLACK]),
        (
            "geosite/classical/geolocation-!cn",
            &[GPL, V2, CUSTOM, GFW, FELIX],
        ),
        ("geoip/classical/cn", &[GPL, GEO, GAO]),
        ("geoip/classical/google", &[GPL, GEO, MAXMIND]),
        ("geoip/classical/facebook", &[GPL, GEO, MAXMIND]),
        ("geoip/classical/private", &[GPL, GEO]),
        (
            "geosite/classical/category-companies",
            &[GPL, V2, CUSTOM, BLACK],
        ),
        (
            "geosite/classical/category-netdisk-!cn",
            &[GPL, V2, CUSTOM, BLACK],
        ),
        (
            "geosite/classical/category-games-!cn@cn",
            &[GPL, V2, CUSTOM, BLACK],
        ),
        (
            "geosite/classical/category-games@cn",
            &[GPL, V2, CUSTOM, BLACK],
        ),
        (
            "geosite/classical/category-entertainment@cn",
            &[GPL, V2, CUSTOM, BLACK],
        ),
        ("geosite/classical/gfw", &[GPL, GFW]),
    ];
    for (key, terms) in cases {
        for ext in ["list", "yaml", "yml"] {
            let path = format!("{key}.{ext}");
            assert!(classical.origin.accepts(&path));
            assert_eq!(meta.origin.accepts(&path), ext == "list");
            let mut a = Attribution::default();
            a.add(&classical, &path);
            assert_eq!(a.terms, terms.iter().copied().collect(), "{path}");
            if key.contains("category-") {
                let file = if key.ends_with("@cn") {
                    "SteamCN.list"
                } else {
                    "OneDrive.list"
                };
                assert!(a.files.keys().next().unwrap().ends_with(file));
            }
            assert_eq!(
                a.files.values().next().unwrap(),
                &BTreeSet::from([format!("geo/{path}")])
            );
        }
    }
}

#[test]
fn only_exact_site_names_receive_their_contributors() {
    let s = source("geo/geosite/classical", "classical");
    for (base, upstream, text) in [
        ("win-spy", "data/hosts/spy.txt", WINDOWS),
        ("win-update", "data/hosts/update.txt", WINDOWS),
        ("win-extra", "data/hosts/extra.txt", WINDOWS),
        ("google-cn", "google.china.conf", FELIX),
        ("apple-cn", "apple.china.conf", FELIX),
    ] {
        for ext in ["list", "yaml", "yml"] {
            let file = format!("{base}.{ext}");
            let body = if ext == "list" {
                "DOMAIN,sample.invalid"
            } else {
                "payload:\n  - \"DOMAIN,sample.invalid\""
            };
            assert!(s.origin.accepts(&file));
            let snapshot = domain::validate(
                &s.origin,
                s.snapshot_commit.clone(),
                "b".repeat(40),
                "synthetic".into(),
                BTreeMap::from([(file.clone(), body.into())]),
            )
            .unwrap();
            assert_eq!(snapshot.files[&file].payload, "DOMAIN,sample.invalid\n");
            let mut a = Attribution::default();
            a.add(&s, &file);
            assert_eq!(a.terms.len(), 3, "{file}");
            assert!(a.terms.contains(GPL) && a.terms.contains(text));
            assert!(a.terms.iter().any(|t| t.contains(upstream)));
        }
    }
    for file in [
        "Win-Spy.yaml",
        "win-spy2.list",
        "win-spy.list.yml",
        "apple-cn-old.yml",
        "sub/win-spy.yml",
        "apple-cn.YAML",
        "google-cn.yaml.bak",
        "win-extra.txt",
    ] {
        let mut a = Attribution::default();
        a.add(&s, file);
        assert!(a.terms.is_empty() && a.files.is_empty(), "{file}");
    }
    let mut ip = Attribution::default();
    ip.add(&source("geo/geoip/classical", "classical"), "win-spy.yaml");
    assert!(ip.terms.is_empty());
}

#[test]
fn single_file_uses_the_registered_path_not_the_segment_name() {
    let mut checked = 0;
    for [_, repo, _, path, adapter, ..] in SOURCES.iter() {
        let license = match repo.as_str() {
            "crazy-max/WindowsSpyBlocker" => WINDOWS,
            "felixonmars/dnsmasq-china-list" => FELIX,
            "MetaCubeX/meta-rules-dat" if path == "resouces/proxy.txt" => GPL,
            _ => continue,
        };
        let mut s = source(path, adapter);
        s.origin.repo = repo.clone();
        assert!(s.origin.single());
        let mut a = Attribution::default();
        a.add(&s, "geo/geosite/classical/win-extra.yml");
        assert_eq!(a.terms, BTreeSet::from([license]));
        assert_eq!(
            a.files.values().next().unwrap(),
            &BTreeSet::from([path.clone()])
        );
        checked += 1;
    }
    assert_eq!(checked, 7);
}
#[test]
fn lite_files_at_every_directory_depth() {
    for ext in ["list", "yaml", "yml"] {
        for root in ["geo-lite", "geo-lite/geosite", "geo-lite/geosite/classical"] {
            for (name, term) in [
                ("cn", BLACK),
                ("private", V2),
                ("biliintl", "xishang0128 · NOASSERTION"),
            ] {
                let file = format!("geo-lite/geosite/classical/{name}.{ext}");
                let mut a = Attribution::default();
                a.add(&source(root, "classical"), &file[root.len() + 1..]);
                assert_eq!(a.terms, BTreeSet::from([GPL, term]));
                assert_eq!(
                    a.files
                        .keys()
                        .next()
                        .unwrap()
                        .ends_with("China_Domain.yaml"),
                    name == "cn"
                );
                assert_eq!(a.files.values().next().unwrap(), &BTreeSet::from([file]));
            }
        }
    }
}

#[test]
fn indirect_credits_follow_the_physical_input() {
    let mut s = source("china46.txt", "cidr");
    s.origin.repo = "gaoyifan/china-operator-ip".into();
    let mut a = Attribution::default();
    a.add(&s, "ip-google");
    assert_eq!(a.terms, BTreeSet::from([GAO, RIS, CN_INPUTS, OBSERVATIONS]));
    s.origin.path = "unknown.txt".into();
    let mut other = Attribution::default();
    other.add(&s, "china46.txt");
    assert!(other.terms.is_empty());
    s.origin=domain::Origin::parse(&json!({"repo":"api.routeviews.org/guest","reference":"live","adapter":"routeviews","path":"asn/62041"})).unwrap();
    other.add(&s, "ip-cn");
    assert_eq!(other.terms, BTreeSet::from([OBSERVATIONS]));
    a.add(&s, "ip-telegram");
    assert_eq!(a.terms.len(), 4);
}
