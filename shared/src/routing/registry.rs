//! Native reference registry. The last column distinguishes ordinary inputs,
//! a mixed tree with per-file restrictions, and sources requiring review.
use std::sync::LazyLock;

pub const OBSERVER: &str = "api.routeviews.org/guest";
pub const FEED: &str = "routeviews";
pub const ACCELERATED: &str = "accelerated-domains.china.conf";
pub const CHINA: &str = "china46.txt";

pub static NETWORKS: LazyLock<Vec<(String, Vec<u32>)>> = LazyLock::new(|| {
    serde_json::from_str(include_str!("networks.json")).expect("invalid public network selectors")
});
pub static SOURCES: LazyLock<Vec<[String; 7]>> = LazyLock::new(|| {
    let mut sources: Vec<[String; 7]> =
        serde_json::from_str(include_str!("origins.json")).expect("invalid native source registry");
    for (service, asns) in NETWORKS.iter() {
        for asn in asns {
            sources.push([
                format!("RouteViews · {service} · AS{asn}"),
                OBSERVER.into(),
                "live".into(),
                format!("asn/{asn}"),
                FEED.into(),
                "CC-BY-4.0".into(),
                "open".into(),
            ]);
        }
    }
    sources
});

// Notice lookup for existing or operator-supplied inputs. Never enumerate
// this table for registration, scheduled work or fallback.
pub static KNOWN: LazyLock<Vec<[String; 7]>> = LazyLock::new(|| {
    let mut all = SOURCES.clone();
    all.extend(
        serde_json::from_str::<Vec<[String; 7]>>(include_str!("manual.json"))
            .expect("invalid source notices"),
    );
    all
});

pub fn initially_enabled(row: &[String; 7]) -> bool {
    row[6] != "review" || matches!(row[3].as_str(), "text/telegram.txt" | "text/twitter.txt")
}

pub fn notice(repo: &str, path: &str) -> Option<(&'static str, &'static str)> {
    if repo == OBSERVER {
        return Some(("CC-BY-4.0", "open"));
    }
    let rows = || KNOWN.iter().filter(|r| repo.eq_ignore_ascii_case(&r[1]));
    if let Some(row) = rows().find(|row| row[3] == path) {
        return Some((&row[5], &row[6]));
    }
    // Other paths don't inherit a permissive file label. A parent directory
    // may contain any of its children, even under a different parser.
    if rows().any(|r| r[6] != "open") {
        return Some(("Mixed repository / check selected file", "review"));
    }
    None
}
#[test]
fn outside_registered_paths() {
    for name in [
        "rule",
        "rule/Clash/OneDrive",
        "rule/other",
        "RULE/CLASH/ChinaMax/a",
    ] {
        assert_eq!(
            notice("BlackMatrix7/IOS_RULE_SCRIPT", name).unwrap().1,
            "review"
        );
    }
    assert_eq!(notice("custom/example", "rule"), None);
}
#[test]
fn independent_pins() {
    let mut unique = std::collections::BTreeSet::new();
    assert_eq!(SOURCES.len(), 20);
    for [_, repo, pin, path, adapter, _, mode] in SOURCES.iter() {
        assert!(unique.insert((repo, path)));
        assert_eq!(mode, "open");
        if adapter == FEED {
            assert_eq!(repo, OBSERVER);
            assert_eq!(pin, "live");
            assert!(path.starts_with("asn/"));
        } else {
            assert_eq!(pin.len(), 40);
            assert!(pin.bytes().all(|c| c.is_ascii_hexdigit()));
        }
    }
}
