//! Simulate the emitted rule order, including generated guards. No network
//! lookups: a bare domain/IP does not imply a UDP packet or port.
use super::*;
use combine::{Compiled, Segment};
use ipnet::IpNet;
use std::net::IpAddr;

// The full native inputs currently fit within this budget. Fail closed on
// exhaustion instead of silently skipping predicates to return a later rule.
const MAX_REGEX: usize = 256;
struct Matcher<'a> {
    host: String,
    ip: Option<IpAddr>,
    regex: BTreeMap<&'a str, bool>,
}
impl<'a> Matcher<'a> {
    fn new(input: &str) -> Result<Self> {
        let host = input.trim_end_matches('.').to_ascii_lowercase();
        let ip = host.parse::<IpAddr>().ok();
        ensure(
            ip.is_some()
                || host.len() <= 253
                    && host.split('.').all(|s| {
                        !s.is_empty()
                            && s.len() <= 63
                            && s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
                    }),
            BAD,
        )?;
        Ok(Self {
            host,
            ip,
            regex: BTreeMap::new(),
        })
    }
    fn matches(&mut self, line: &'a str) -> Result<bool> {
        let Some((kind, value)) = line.split_once(',') else {
            return Ok(false);
        };
        if let Some(ip) = self.ip {
            return Ok(matches!(kind, "IP-CIDR" | "IP-CIDR6" | "IP6-CIDR")
                && value
                    .trim_end_matches(",no-resolve")
                    .parse::<IpNet>()
                    .is_ok_and(|net| net.contains(&ip)));
        }
        let host = &self.host;
        Ok(match kind {
            "DOMAIN" => host.eq_ignore_ascii_case(value),
            "DOMAIN-SUFFIX" => {
                host.eq_ignore_ascii_case(value)
                    || host.len() > value.len()
                        && host.as_bytes()[host.len() - value.len() - 1] == b'.'
                        && host[host.len() - value.len()..].eq_ignore_ascii_case(value)
            }
            "DOMAIN-KEYWORD" => host.contains(&value.to_ascii_lowercase()),
            "DOMAIN-REGEX" => {
                if let Some(answer) = self.regex.get(value) {
                    return Ok(*answer);
                }
                ensure(
                    self.regex.len() < MAX_REGEX,
                    Error(Failure::Busy, "simulation regex limit"),
                )?;
                let re = regex::RegexBuilder::new(value)
                    .case_insensitive(true)
                    .size_limit(1 << 20)
                    .dfa_size_limit(1 << 20)
                    .build()
                    .map_err(|_| BAD)?;
                let answer = re.is_match(host);
                self.regex.insert(value, answer);
                answer
            }
            _ => false,
        })
    }
}
struct Rule<'a> {
    layer: &'a str,
    id: &'a str,
    condition: &'a str,
    to: &'a str,
    segment: Option<&'a Segment>,
}
fn ordered<'a>(spec: &'a Spec, data: &'a Compiled) -> Result<Vec<Rule<'a>>> {
    let policy = &data.report["policy"];
    let mut rows = vec![];
    if let Some(lines) = policy["rules"].as_array() {
        let origins = policy["origins"].as_array().ok_or(DOWN)?;
        ensure(origins.len() == lines.len(), DOWN)?;
        let aliases = policy["sets"]
            .as_array()
            .ok_or(DOWN)?
            .iter()
            .zip(data.resources())
            .map(|(row, s)| Ok((field(row, "name")?, s)))
            .collect::<Result<BTreeMap<_, _>>>()?;
        for (line, origin) in lines.iter().zip(origins) {
            let rule = line
                .as_str()
                .ok_or(DOWN)?
                .trim_end_matches(",no-resolve")
                .trim_end_matches(",dns-failed");
            let (condition, to) = rule.rsplit_once(',').ok_or(DOWN)?;
            let segment = condition
                .strip_prefix("RULE-SET,")
                .map(|name| aliases.get(name).copied().ok_or(DOWN))
                .transpose()?;
            rows.push(Rule {
                layer: field(origin, "layer")?,
                id: field(origin, "id")?,
                condition,
                to,
                segment,
            });
        }
    } else {
        for s in data.resources() {
            rows.push(Rule {
                layer: match s.source {
                    -2 => "local",
                    -1 => "addition",
                    _ => "upstream",
                },
                id: &s.path,
                condition: &s.path,
                to: &s.target,
                segment: Some(s),
            })
        }
        rows.push(Rule {
            layer: "terminal",
            id: "terminal",
            condition: "FINAL",
            to: &spec.terminal,
            segment: None,
        });
    }
    Ok(rows)
}
fn trace(layout: Option<&proxy::Resolution>, spec: &Spec, to: &str) -> Result<Vec<String>> {
    let mut path = vec![proxy::exported(spec, to)?.to_string()];
    if let Some(layout) = layout {
        for _ in 0..8 {
            let Some(row) = layout
                .groups
                .iter()
                .find(|g| g["name"] == path[path.len() - 1])
            else {
                break;
            };
            let Some(first) = row["ordered"][0].as_str() else {
                break;
            };
            path.push(first.into());
        }
    }
    Ok(path)
}
pub fn simulate(
    spec: &Spec,
    data: &Compiled,
    layout: Option<&proxy::Resolution>,
    input: &str,
) -> Result<V> {
    let mut matcher = Matcher::new(input)?;
    for (pos, row) in ordered(spec, data)?.into_iter().enumerate() {
        let mut hit = None;
        if let Some(segment) = row.segment {
            for line in &segment.lines {
                if matcher.matches(line)? {
                    hit = Some(line.as_str());
                    break;
                }
            }
        } else if row.layer == "terminal" || matcher.matches(row.condition)? {
            hit = Some(row.condition);
        }
        if let Some(hit) = hit {
            let chain = trace(layout, spec, row.to)?;
            if chain.last().is_some_and(|s| s == "PASS") {
                continue;
            }
            return Ok(
                json!({"target":matcher.host,"layer":row.layer,"index":pos+1,"rule":row.condition,
                "condition":hit,"id":row.id,"group":row.to,"chain":chain,"exit":chain.last()}),
            );
        }
    }
    Err(MISSING)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn domain_and_network_boundaries() {
        for (condition, target, yes) in [
            ("DOMAIN-SUFFIX,example.com", "api.example.com", true),
            ("DOMAIN-SUFFIX,example.com", "notexample.com", false),
            ("DOMAIN-SUFFIX,ExAmPle.Org", "test.EXAMPLE.org.", true),
            ("DOMAIN,ExAmPle.org", "EXAMPLE.ORG", true),
            ("DOMAIN-KEYWORD,AMP", "example.org", true),
            ("IP-CIDR,192.0.2.0/24", "192.0.2.8", true),
            ("IP-CIDR,192.0.2.0/24", "192.0.3.8", false),
        ] {
            assert_eq!(Matcher::new(target).unwrap().matches(condition), Ok(yes))
        }
    }
    #[test]
    fn repeated_regex_reuses_result_and_overflow_fails_closed() {
        let rows = (0..=MAX_REGEX)
            .map(|i| format!("DOMAIN-REGEX,^T{i}$"))
            .collect::<Vec<_>>();
        let mut matcher = Matcher::new("t0").unwrap();
        for index in 0..MAX_REGEX {
            assert_eq!(matcher.matches(&rows[0]), Ok(true));
            assert_eq!(matcher.matches(&rows[index]), Ok(index == 0));
        }
        assert_eq!(
            matcher.matches(&rows[MAX_REGEX]).unwrap_err().0,
            Failure::Busy
        )
    }
}
