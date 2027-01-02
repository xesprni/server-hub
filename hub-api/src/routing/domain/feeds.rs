//! Normalize reviewed text dialects. Never interpret an upstream program,
//! replacement directive or arbitrary proxy configuration.
use super::*;
use base64::{Engine, engine::general_purpose::STANDARD};

// The upstream DNS conversion selects positive host rules, not URL paths,
// exception rules or regexes. Only a complete ASCII hostname is retained.
fn hostname(s: &str) -> Option<&str> {
    let s = s.trim_start_matches('|').trim_start_matches('.');
    let s = s
        .strip_prefix("https://")
        .or_else(|| s.strip_prefix("http://"))
        .unwrap_or(s);
    let host = s.strip_suffix('^').unwrap_or(s);
    (host.contains('.')
        && host.len() <= 253
        && host.split('.').all(|l| {
            !l.is_empty()
                && l.len() <= 63
                && l.bytes()
                    .all(|c| c.is_ascii_alphanumeric() || b"_-".contains(&c))
        })
        && host.parse::<std::net::IpAddr>().is_err())
    .then_some(host)
}

pub(super) fn convert(format: &str, body: &str) -> Result<Vec<String>> {
    if format == "routeviews" {
        return announcements(body);
    }
    let body = body.trim_start_matches('\u{feff}');
    let decoded;
    let text = if format == "autoproxy" {
        decoded = String::from_utf8(
            STANDARD
                .decode(body.split_whitespace().collect::<String>())
                .map_err(|_| BAD)?,
        )
        .map_err(|_| BAD)?;
        let text = decoded.trim_start_matches('\u{feff}');
        ensure(text.starts_with("[AutoProxy "), BAD)?;
        text
    } else {
        body
    };
    let mut rules = vec![];
    for s in text
        .lines()
        .map(str::trim)
        .filter(|s| !s.is_empty() && !s.starts_with('#'))
    {
        ensure(s.len() <= 4096, BAD)?;
        let (kind, name) = match format {
            "tracker" => {
                let u = url::Url::parse(s).map_err(|_| BAD)?;
                ensure(
                    matches!(u.scheme(), "http" | "https" | "udp" | "ws" | "wss")
                        && u.username().is_empty()
                        && u.password().is_none(),
                    BAD,
                )?;
                let host = u.host_str().ok_or(BAD)?.trim_matches(['[', ']']);
                let rule = if let Ok(ip) = host.parse::<std::net::IpAddr>() {
                    format!("IP-CIDR,{ip}/{}", if ip.is_ipv4() { 32 } else { 128 })
                } else {
                    format!("DOMAIN,{host}")
                };
                ensure(rules.len() < 350_000, BAD)?;
                rules.push(native::canonical(&rule)?);
                continue;
            }
            "autoproxy" => {
                let Some(host) = hostname(s) else { continue };
                ("DOMAIN-SUFFIX", host)
            }
            "cidr" => ("IP-CIDR", s),
            "clash" => {
                if s.starts_with("PROCESS-NAME,") {
                    continue;
                }
                s.split_once(',').ok_or(BAD)?
            }
            "dnsmasq" => (
                "DOMAIN-SUFFIX",
                s.strip_prefix("server=/")
                    .and_then(|s| s.split_once('/'))
                    .ok_or(BAD)?
                    .0,
            ),
            "hosts" => {
                let mut row = s.split_whitespace();
                ensure(row.next() == Some("0.0.0.0"), BAD)?;
                ("DOMAIN", row.next().ok_or(BAD)?)
            }
            "china" => s
                .strip_prefix('.')
                .map_or(("DOMAIN", s), |v| ("DOMAIN-SUFFIX", v)),
            "domains" => {
                let mut fields = s.split(":@");
                let value = fields.next().ok_or(BAD)?;
                if fields.any(|attr| attr == "cn") {
                    continue;
                }
                let (prefix, name) = value.split_once(':').unwrap_or(("domain", value));
                (
                    match prefix {
                        "domain" => "DOMAIN-SUFFIX",
                        "full" => "DOMAIN",
                        "regexp" => "DOMAIN-REGEX",
                        "keyword" => "DOMAIN-KEYWORD",
                        _ => return Err(BAD),
                    },
                    name,
                )
            }
            _ => return Err(BAD),
        };
        ensure(rules.len() < 350_000, BAD)?;
        rules.push(native::canonical(&format!("{kind},{name}"))?);
    }
    ensure(!rules.is_empty(), BAD)?;
    Ok(rules)
}

// Origin observations are overlapping BGP advertisements, not a
// geolocation database. Never accept an empty response or a default route.
fn announcements(body: &str) -> Result<Vec<String>> {
    use ipnet::IpNet;
    let nets: Vec<String> = serde_json::from_str(body).map_err(|_| BAD)?;
    ensure((1..=40_000).contains(&nets.len()), BAD)?;
    let mut out = vec![];
    for line in nets {
        let net: IpNet = line.parse().map_err(|_| BAD)?;
        ensure(net == net.trunc(), BAD)?;
        let public = match net {
            IpNet::V4(n) => n.prefix_len() >= 8,
            IpNet::V6(n) => n.prefix_len() >= 16 && n.network().segments()[0] & 0xe000 == 0x2000,
        };
        ensure(public && !native::reserved(net), BAD)?;
        out.push(net)
    }
    IpNet::aggregate(&out)
        .into_iter()
        .map(|n| native::canonical(&format!("IP-CIDR,{n}")))
        .collect()
}
#[test]
fn observed_routes() {
    assert_eq!(
        announcements(r#"["8.8.8.0/24","8.8.8.0/25","2001:4860::/32"]"#).unwrap(),
        ["IP-CIDR,8.8.8.0/24", "IP-CIDR6,2001:4860::/32"]
    );
    for body in [
        "[]",
        "{}",
        r#"["172.0.0.0/8"]"#,
        r#"["192.0.0.0/8"]"#,
        r#"["3fff::/20"]"#,
        r#"["3fff::/16"]"#,
        r#"["3fff:5::/32"]"#,
        "[\"0.0.0.0/0\"]",
        "[\"10.1.1.0/24\"]",
        "[\"::/0\"]",
        "[\"8.8.8.1/24\"]",
    ] {
        assert!(announcements(body).is_err());
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    /// Optional audit on a local mirror. No downloads during unit tests.
    #[test]
    #[ignore = "supply a source mirror of the registered individual files"]
    fn upstream_dialects() {
        let base = std::path::PathBuf::from(std::env::var_os("ROUTING_AUDIT_INPUTS").unwrap());
        let mut checked = 0;
        for [name, repo, reference, path, adapter, license, _] in
            shared::routing::registry::SOURCES.iter().cloned()
        {
            let origin = Origin::parse(
                &json!({"repo":repo,"path":path,"reference":reference,"adapter":adapter}),
            )
            .unwrap();
            if !origin.single() {
                continue;
            }
            let file = base.join(&repo).join(&path);
            let body = std::fs::read_to_string(file).unwrap();
            let snapshot = validate(
                &origin,
                "a".repeat(40),
                "b".repeat(40),
                license,
                BTreeMap::from([(path.clone(), body)]),
            )
            .unwrap();
            let row = &snapshot.files[&path];
            let spec = Spec::parse(
                &json!({"client":"mihomo","mode":"manual","terminal":"Default",
                "sources":[{"id":1,"items":[{"path":path,"enabled":true,"target":"DIRECT"}]}]}),
            )
            .unwrap();
            let batch = combine::Batch {
                source: 1,
                lineage: repo.clone(),
                name,
                path: path.clone(),
                target: "DIRECT".into(),
                version: snapshot.sha,
                commit: "a".repeat(40),
                payload: row.payload.clone(),
                reason: String::new(),
            };
            let compiled = combine::compile(&spec, vec![batch], "").unwrap();
            assert_eq!(compiled.report["valid"], true);
            let doc = render::independent(&compiled, &spec, "classical").unwrap();
            assert_eq!(doc.body.lines().count(), 1 + row.entries as usize);
            println!("{repo}/{path} {}", row.entries);
            checked += 1;
        }
        assert_eq!(checked, shared::routing::registry::SOURCES.len() - 1);
    }
    #[test]
    fn restricted_dialects() {
        assert_eq!(convert("tracker","udp://test.example:80/announce\nwss://tracker.example/announce\nhttps://web.example/x").unwrap().len(),3);
        for (format, input, result) in [
            ("cidr", "\u{feff}192.0.2.0/24", "IP-CIDR,192.0.2.0/24"),
            ("cidr", "2001:db8::/32", "IP-CIDR6,2001:db8::/32"),
            (
                "clash",
                "PROCESS-NAME,client\nDOMAIN,test.example",
                "DOMAIN,test.example",
            ),
            ("china", ".test.example", "DOMAIN-SUFFIX,test.example"),
            (
                "tracker",
                "https://test.example:443/announce",
                "DOMAIN,test.example",
            ),
            (
                "tracker",
                "udp://test.example:80/announce",
                "DOMAIN,test.example",
            ),
            (
                "tracker",
                "wss://test.example/socket",
                "DOMAIN,test.example",
            ),
            (
                "tracker",
                "udp://192.0.2.1:80/announce",
                "IP-CIDR,192.0.2.1/32",
            ),
            ("hosts", "0.0.0.0 test.example", "DOMAIN,test.example"),
            (
                "dnsmasq",
                "server=/test.example/1.1.1.1",
                "DOMAIN-SUFFIX,test.example",
            ),
            (
                "domains",
                "full:other.example:@cn\ndomain:test.example",
                "DOMAIN-SUFFIX,test.example",
            ),
        ] {
            assert_eq!(convert(format, input).unwrap(), [result]);
        }
        assert!(convert("clash", "DOMAIN,safe.example,DIRECT").is_err());
        let value = STANDARD.encode("[AutoProxy 0.2.9]\n||test.example^\n@@||ignored.example\n||narrow.example/path\nhttps://narrow.example/foo\n");
        assert_eq!(
            convert("autoproxy", &value).unwrap(),
            ["DOMAIN-SUFFIX,test.example"]
        );
    }
}
