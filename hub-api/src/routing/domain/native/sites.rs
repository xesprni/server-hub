//! Projection of positive GeoSite predicates. Unlike native includes, the
//! classical view treats a requested attribute literally (including "@-…").
//! Within a single OR set use stable input order for ties. Neither source map
//! iteration order nor a particular release's unstable sort is a contract.
use super::*;

fn project(raw: &Library, key: &str, budget: &mut usize) -> Result<Vec<Item>> {
    let mut selected = Vec::new();
    let (base, filter) = key.split_at(key.find('@').unwrap_or(key.len()));
    collect(raw, base, &mut Vec::new(), budget, &mut selected, 0)?;
    if !filter.is_empty() {
        selected.retain(|item| item.tags.iter().any(|t| t == filter));
    }
    let rank = |i: &Item| {
        if !i.tags.is_empty() {
            (4, 0)
        } else if i.rule.starts_with("DOMAIN,") {
            (0, 0)
        } else if i.rule.starts_with("DOMAIN-SUFFIX,") {
            (1, i.rule.matches('.').count())
        } else if i.rule.starts_with("DOMAIN-REGEX,") {
            (2, 0)
        } else {
            (3, 0)
        }
    };
    selected.sort_by_key(rank);
    let mut roots = HashSet::new();
    selected.retain(|i| {
        if !i.tags.is_empty() {
            return true;
        }
        let Some(name) = i.rule.strip_prefix("DOMAIN-SUFFIX,") else {
            return true;
        };
        !name
            .match_indices('.')
            .any(|(p, _)| roots.contains(&name[p + 1..]))
            && roots.insert(name.to_owned())
    });
    ensure(!selected.is_empty(), conflict("empty site projection"))?;
    Ok(selected)
}

fn collect<'a>(
    raw: &'a Library,
    key: &str,
    filters: &mut Vec<&'a str>,
    budget: &mut usize,
    selected: &mut Vec<Item>,
    depth: usize,
) -> Result<()> {
    ensure(depth < 64, BAD)?;
    let rows = raw.get(key).ok_or(MISSING)?;
    for row in rows {
        *budget = budget.checked_sub(1).ok_or(BAD)?;
        let Row::Rule(item) = row else { continue };
        let mut item = item.clone();
        // Both names are first-party rows in data/steam. This local routing
        // choice only classifies existing rows, it cannot add a missing host.
        if key == "steam"
            && matches!(
                item.rule.as_str(),
                "DOMAIN-SUFFIX,steamserver.net" | "DOMAIN-SUFFIX,steamusercontent.com"
            )
            && !item.tags.iter().any(|t| t == "@cn")
        {
            item.tags.push("@cn".into());
        }
        if filters.iter().all(|f| item.tags.iter().any(|t| t == f)) {
            ensure(selected.len() < 350_000, BAD)?;
            selected.push(item);
        }
    }
    for row in rows {
        if let Row::Include(child, tags) = row {
            let n = filters.len();
            filters.extend(tags.iter().map(String::as_str));
            collect(raw, child, filters, budget, selected, depth + 1)?;
            filters.truncate(n);
        }
    }
    Ok(())
}

// IANA protocol registry number assignments. Local policy coalesces adjacent
// unspecified/loopback addresses and multicast/reserved IPv4 space. Include
// the historical transition block for compatibility. See notices for sources.
const SPECIAL: [&str; 28] = [
    "0.0.0.0/8",
    "10.0.0.0/8",
    "100.64.0.0/10",
    "127.0.0.0/8",
    "169.254.0.0/16",
    "172.16.0.0/12",
    "192.0.0.0/24",
    "192.0.2.0/24",
    "192.31.196.0/24",
    "192.52.193.0/24",
    "192.88.99.0/24",
    "192.168.0.0/16",
    "198.18.0.0/15",
    "198.51.100.0/24",
    "203.0.113.0/24",
    "224.0.0.0/3",
    "::/127",
    "64:ff9b::/96",
    "64:ff9b:1::/48",
    "100::/64",
    "2001::/23",
    "2001:db8::/32",
    "2620:4f:8000::/48",
    "3fff::/20",
    "5f00::/16",
    "fc00::/7",
    "fe80::/10",
    "ff00::/8",
];
pub(in crate::routing::domain) fn reserved(net: ipnet::IpNet) -> bool {
    static BLOCKS: std::sync::LazyLock<[ipnet::IpNet; 28]> =
        std::sync::LazyLock::new(|| SPECIAL.map(|s| s.parse().expect("valid special network")));
    BLOCKS
        .iter()
        .any(|block| block.contains(&net) || net.contains(block))
}
fn special() -> Result<Vec<Item>> {
    SPECIAL
        .into_iter()
        .map(|net| {
            Ok(Item {
                rule: canonical(&format!("IP-CIDR,{net}"))?,
                tags: vec![],
            })
        })
        .collect()
}

pub(super) fn build(
    raw: &Library,
    files: &mut Files,
    bytes: &mut usize,
    budget: &mut usize,
) -> Result<()> {
    let mut add = |path: String, items: Vec<Item>, kind: &str| {
        let rows = items.iter().collect::<Vec<_>>();
        let body = rows
            .iter()
            .map(|i| i.rule.as_str())
            .collect::<Vec<_>>()
            .join("\n");
        library::insert(files, path, body, kind, &rows, bytes)
    };
    for name in shared::routing::plan::sites() {
        add(
            format!("local/sites/{name}"),
            project(raw, &name, budget)?,
            "variants",
        )?;
    }
    add("local/networks/special-use".into(), special()?, "geoip")
}

#[test]
fn steam_is_filtered_from_this_revision() {
    let mut raw = Library::new();
    raw.insert(
        "steam".into(),
        parse_v2("steamserver.net\nother.example\nfull:here.example @cn").unwrap(),
    );
    let got = project(&raw, "steam@cn", &mut 1000).unwrap();
    assert_eq!(got.len(), 2);
    assert_eq!(got[0].rule, "DOMAIN-SUFFIX,steamserver.net");
    raw.get_mut("steam").unwrap().remove(0);
    assert_eq!(project(&raw, "steam@cn", &mut 1000).unwrap().len(), 1);
    let ips = special().unwrap();
    assert_eq!(ips.len(), 28);
    assert_eq!(ips[16].rule, "IP-CIDR6,::/127");
}
