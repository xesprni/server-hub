//! Canonical rules preserve the first occurrence and original attribute filters.
use super::*;
use ipnet::IpNet;
use std::collections::HashSet;

pub fn canonical(input: &str) -> Result<String> {
    ensure(
        !input.is_empty()
            && input.len() <= 2048
            && !input.chars().any(char::is_control)
            && !input.contains("://"),
        BAD,
    )?;
    let (ty, value) = input.split_once(',').ok_or(BAD)?;
    let v = value.strip_suffix(",no-resolve").unwrap_or(value);
    ensure(!v.is_empty(), BAD)?;
    match ty {
        "DOMAIN" | "DOMAIN-SUFFIX" | "DOMAIN-KEYWORD" => {
            ensure(
                v.len() <= 255
                    && v.bytes()
                        .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b)),
                BAD,
            )?;
            Ok(format!("{ty},{}", v.to_ascii_lowercase()))
        }
        "DOMAIN-REGEX" => {
            ensure(v.len() <= 1024 && !v.contains(['\r', '\n']), BAD)?;
            regex::RegexBuilder::new(v)
                .size_limit(1 << 20)
                .build()
                .map_err(|_| BAD)?;
            Ok(input.to_owned())
        }
        "IP-CIDR" | "IP6-CIDR" | "IP-CIDR6" => {
            let n: IpNet = v.parse().map_err(|_| BAD)?;
            Ok(format!(
                "{},{}",
                if n.addr().is_ipv4() {
                    "IP-CIDR"
                } else {
                    "IP-CIDR6"
                },
                n.trunc()
            ))
        }
        "IP-ASN" => {
            let n: u32 = v.parse().map_err(|_| BAD)?;
            ensure(n > 0, BAD)?;
            Ok(format!("IP-ASN,{n}"))
        }
        _ => Err(BAD),
    }
}
#[derive(Clone)]
struct Item {
    rule: String,
    tags: Vec<String>,
}
enum Row {
    Rule(Item),
    Include(String, Vec<String>),
}
type Library = BTreeMap<String, Vec<Row>>;

fn parse_v2(body: &str) -> Result<Vec<Row>> {
    body.lines()
        .filter_map(|s| {
            let line = s.split('#').next()?.trim();
            (!line.is_empty()).then_some(line)
        })
        .map(|line| {
            let mut tokens = line.split_whitespace();
            let first = tokens.next().ok_or(BAD)?;
            let attrs = tokens.map(str::to_owned).collect::<Vec<_>>();
            ensure(
                attrs.len() <= 16 && attrs.iter().all(|x| x.starts_with('@') && x.len() < 80),
                BAD,
            )?;
            let (kind, value) = first.split_once(':').unwrap_or(("domain", first));
            if kind == "include" {
                return Ok(Row::Include(value.to_owned(), attrs));
            }
            let ty = match kind {
                "domain" => "DOMAIN-SUFFIX",
                "full" => "DOMAIN",
                "keyword" => "DOMAIN-KEYWORD",
                "regexp" => "DOMAIN-REGEX",
                _ => return Err(BAD),
            };
            Ok(Row::Rule(Item {
                rule: canonical(&format!("{ty},{value}"))?,
                tags: attrs,
            }))
        })
        .collect()
}
fn expand<'a>(
    key: &'a str,
    lib: &'a Library,
    trail: &mut BTreeSet<&'a str>,
    budget: &mut usize,
    out: &mut Vec<&'a Item>,
    filters: &mut Vec<&'a str>,
) -> Result<()> {
    ensure(trail.len() < 64 && trail.insert(key), BAD)?;
    for row in lib.get(key).ok_or(BAD)? {
        *budget = budget.checked_sub(1).ok_or(BAD)?;
        match row {
            Row::Include(child, attrs) => {
                let n = filters.len();
                filters.extend(attrs.iter().map(String::as_str));
                expand(child, lib, trail, budget, out, filters)?;
                filters.truncate(n);
            }
            Row::Rule(item) => {
                if filters.iter().all(|f| match f.strip_prefix("@-") {
                    Some(tag) => !item.tags.iter().any(|s| s.strip_prefix('@') == Some(tag)),
                    None => item.tags.iter().any(|t| t == f),
                }) {
                    out.push(item);
                }
            }
        }
    }
    trail.remove(key);
    Ok(())
}

fn classical(path: &str, body: &str) -> Result<Vec<String>> {
    let mut list = vec![];
    let yaml = !path.ends_with(".list");
    let mut header = false;
    for line in body
        .lines()
        .map(str::trim)
        .filter(|s| !s.is_empty() && !s.starts_with('#'))
    {
        let mut value = line.to_owned();
        if yaml {
            if !header {
                ensure(matches!(line, "payload:" | "\"payload\":"), BAD)?;
                header = true;
                continue;
            }
            let s = line.strip_prefix("- ").ok_or(BAD)?.trim();
            value = if s.starts_with('"') {
                serde_json::from_str(s).map_err(|_| BAD)?
            } else {
                s.strip_prefix('\'')
                    .and_then(|v| v.strip_suffix('\''))
                    .unwrap_or(s)
                    .to_owned()
            };
        }
        list.push(canonical(&value)?);
    }
    ensure(!list.is_empty(), BAD)?;
    Ok(list)
}
pub fn validate(
    origin: &Origin,
    commit: String,
    tree: String,
    license: String,
    raw: BTreeMap<String, String>,
) -> Result<Snapshot> {
    let v2 = origin.adapter == "v2fly";
    let mut lib = Library::new();
    if v2 {
        for (k, body) in &raw {
            lib.insert(k.clone(), parse_v2(body)?);
        }
    }
    let mut files = Files::new();
    let mut budget = 5_000_000usize;
    let (mut total, mut edges, mut limited, mut groups, mut payload_bytes) = (0, 0, 0, 0, 0);
    for (path, body) in raw {
        let (kind, rows) = if v2 {
            let mut acc = Vec::new();
            expand(
                &path,
                &lib,
                &mut BTreeSet::new(),
                &mut budget,
                &mut acc,
                &mut vec![],
            )?;
            let count = lib[&path]
                .iter()
                .filter(|r| matches!(r, Row::Include(..)))
                .count();
            edges += count;
            if count > 0 {
                groups += 1;
            }
            (
                if count > 0 { "groups" } else { "services" },
                acc.into_iter().map(|x| x.rule.clone()).collect(),
            )
        } else {
            (
                if path.starts_with("geoip/") {
                    "geoip"
                } else if origin.adapter == "meta" {
                    "geosite"
                } else {
                    "rules"
                },
                classical(&path, &body)?,
            )
        };
        let mut unique = HashSet::new();
        let mut payload = String::new();
        let mut reason = String::new();
        for line in rows {
            if !unique.insert(line.clone()) {
                continue;
            }
            if line.starts_with("DOMAIN-REGEX,") {
                reason = "unverified-domain-regex".into();
            }
            payload.push_str(&line);
            payload.push('\n');
        }
        if !reason.is_empty() {
            limited += 1;
        }
        let entries = unique.len() as i32;
        total += entries;
        payload_bytes += payload.len();
        ensure(payload_bytes < 100 * 1024 * 1024 && total <= 3_000_000, BAD)?;
        let digest = hash(&body);
        files.insert(
            path,
            SourceFile {
                body,
                payload,
                digest,
                entries,
                kind: kind.to_owned(),
                client: "mihomo".into(),
                format: "classical".into(),
                reason,
            },
        );
    }
    ensure(!files.is_empty() && total > 0, BAD)?;
    let summary = json!({"commit":commit,"origin":origin,"license":license,"counts":{"files":files.len(),"rules":total,"includes":edges,"groups":groups,"limited":limited}});
    Ok(Snapshot {
        sha: origin.version(&commit),
        tree,
        files,
        summary,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn filters_and_order() {
        let lib = BTreeMap::from([
            (
                "leaf".to_owned(),
                parse_v2("a.net @cn\nfull:x.org @ads\n").unwrap(),
            ),
            (
                "root".to_owned(),
                parse_v2("include:leaf @-cn\ninclude:leaf @cn").unwrap(),
            ),
        ]);
        let mut output = vec![];
        expand(
            "root",
            &lib,
            &mut BTreeSet::new(),
            &mut 8,
            &mut output,
            &mut vec![],
        )
        .unwrap();
        assert_eq!(output[0].rule, "DOMAIN,x.org");
        assert_eq!(output[1].rule, "DOMAIN-SUFFIX,a.net");
    }
    #[test]
    fn cycles_and_urls() {
        let lib = BTreeMap::from([("loop".to_owned(), parse_v2("include:loop").unwrap())]);
        assert!(
            expand(
                "loop",
                &lib,
                &mut BTreeSet::new(),
                &mut 10,
                &mut vec![],
                &mut vec![]
            )
            .is_err()
        );
        assert!(classical("x.list", "RULE-SET,http://127.0.0.1").is_err());
        assert!(classical("x.yaml", "payload:\n  - !!exec x").is_err());
    }
}
