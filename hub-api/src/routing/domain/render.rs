//! Original client adapters. A rule set has matching conditions only.
//! The client configuration supplies the ordered policy and a single final route.
use super::*;
mod module;
use combine::{Compiled, Segment};

#[derive(Clone)]
pub struct Document {
    pub body: String,
    pub format: String,
    pub node_count: usize,
    pub rule_count: usize,
}
fn shadow(line: &str) -> String {
    let line = line.replacen("IP-CIDR6,", "IP6-CIDR,", 1);
    if line.starts_with("IP-") || line.starts_with("IP6-") {
        format!("{line},no-resolve")
    } else {
        line
    }
}
fn yaml(items: &[String]) -> String {
    let mut out = String::from("payload:\n");
    for line in items {
        out.push_str("  - ");
        out.push_str(&json!(line).to_string());
        out.push('\n');
    }
    out
}
pub fn provider(segment: &Segment, mi: bool) -> Document {
    if mi {
        Document {
            format: "classical".into(),
            node_count: 0,
            rule_count: segment.lines.len(),
            body: yaml(&segment.lines),
        }
    } else {
        Document {
            format: "list".into(),
            node_count: 0,
            rule_count: segment.lines.len(),
            body: segment
                .lines
                .iter()
                .map(|s| {
                    if segment.resolve {
                        s.replacen("IP-CIDR6,", "IP6-CIDR,", 1)
                    } else {
                        shadow(s)
                    }
                })
                .collect::<Vec<_>>()
                .join("\n")
                + "\n",
        }
    }
}
pub fn ad_module(spec: &Spec, url: &str) -> Result<Document> {
    let items = spec
        .module_exceptions
        .as_ref()
        .ok_or(BAD)?
        .iter()
        .map(|s| format!("({s})"))
        .collect::<Vec<_>>();
    let guard = if items.len() == 1 {
        items[0].clone()
    } else {
        format!("(OR,({}))", items.join(","))
    };
    Ok(Document {
        body: format!(
            "#!name=广告拦截\n#!desc=启用时拒绝广告请求，保留精确服务例外。关闭后沿用原有分流。\n\n[Rule]\nAND,((RULE-SET,{url}),(NOT,({guard}))),REJECT\n"
        ),
        format: "module".into(),
        node_count: 0,
        rule_count: 1,
    })
}
pub fn independent(compiled: &Compiled, spec: &Spec, format: &str) -> Result<Document> {
    ensure(compiled.published.is_none(), BAD)?;
    ensure(
        compiled.report["adaptations"]["terminal"] == 0
            && compiled.report["adaptations"]["excluded"]
                .as_array()
                .is_none_or(Vec::is_empty),
        conflict("terminal requires merged config"),
    )?;
    let mi = spec.client == "mihomo";
    let lines = compiled.groups.iter().flat_map(|s| s.lines.iter());
    let body = match format {
        "classical" if mi => yaml(&lines.cloned().collect::<Vec<_>>()),
        "domain" if mi && compiled.report["domain"] == true => {
            let names = lines
                .map(|s| {
                    s.strip_prefix("DOMAIN-SUFFIX,")
                        .map(|v| format!("+.{v}"))
                        .unwrap_or_else(|| s.trim_start_matches("DOMAIN,").to_string())
                })
                .collect::<Vec<_>>();
            yaml(&names)
        }
        "list" if !mi => lines.map(|v| shadow(v)).collect::<Vec<_>>().join("\n") + "\n",
        "module"
            if !mi
                && compiled
                    .groups
                    .iter()
                    .all(|s| s.target == "REJECT" || s.source == -3) =>
        {
            module::render(compiled)?
        }
        _ => return Err(conflict("format not supported for selected rules")),
    };
    Ok(Document {
        body,
        format: format.into(),
        node_count: 0,
        rule_count: compiled.groups.iter().map(|s| s.lines.len()).sum(),
    })
}

use super::groups::{scoped, selectors};
pub fn merged(
    spec: &Spec,
    compiled: &Compiled,
    nodes: &[V],
    credential: &str,
    urls: &[String],
    resolved: Option<&proxy::Resolution>,
) -> Result<Document> {
    let mut scoped_nodes;
    let nodes = if spec.node_group_ids.is_empty() {
        nodes
    } else {
        scoped_nodes = nodes.to_vec();
        proxy::restrict(spec, &mut scoped_nodes);
        &scoped_nodes
    };
    ensure(
        !nodes.is_empty() && urls.len() == compiled.resources().len(),
        BAD,
    )?;
    ensure(nodes.len() <= 5000, BAD)?;
    let mi = spec.client == "mihomo";
    let names = nodes
        .iter()
        .map(|n| Ok(format!("{}-{}", key(n, "name")?, num(n, "id")?)))
        .collect::<Result<Vec<_>>>()?;
    ensure(spec.proxy_groups.is_some() == resolved.is_some(), CONFLICT)?;
    let groups = if resolved.is_some() {
        vec![]
    } else {
        selectors(&names, spec)
    };
    let mut providers = json!({});
    let mut limits = if let Some(layout) = &compiled.published {
        layout.rules(spec, urls, &mut providers)?
    } else if let Some(bundle) = &compiled.bundle {
        let names = urls
            .iter()
            .enumerate()
            .map(|(i, url)| {
                if mi {
                    let name = format!("set-{i}");
                    providers[&name] = provider_spec(url);
                    name
                } else {
                    url.clone()
                }
            })
            .collect::<Vec<_>>();
        bundle.rules(spec, &names)?
    } else {
        let mut limits = vec![];
        let mut first_source = None;
        for (i, (segment, url)) in compiled.groups.iter().zip(urls).enumerate() {
            if segment.source > 0 && first_source.is_none() {
                first_source = Some(limits.len());
            }
            let mut target = if resolved.is_some() {
                segment.target.clone()
            } else {
                scoped(segment.source, &segment.target)
            };
            if mi && segment.target == "Advertising" {
                target = "Advertising".into();
            }
            let name = format!("source-{}-{}", segment.source, i);
            if mi {
                providers[&name] = provider_spec(url);
            }
            let key = if mi { &name } else { url };
            let suffix = if mi && segment.lines.iter().all(|l| l.starts_with("IP-")) {
                ",no-resolve"
            } else {
                ""
            };
            if segment.source == -3 {
                for line in &segment.lines {
                    limits.push(udp(mi, line));
                }
            }
            limits.push(format!("RULE-SET,{key},{target}{suffix}"));
        }
        let boundary = first_source.unwrap_or(limits.len());
        let mut standard = vec![];
        if spec.template {
            for item in spec.profile().guards.iter().chain(&spec.profile().bypass) {
                standard.extend(item.lines(mi));
            }
        }
        if spec.reject_quic {
            standard.push(udp(mi, "DST-PORT,443"));
        }
        if spec.template {
            for item in spec.profile().before.iter().chain(&spec.profile().after) {
                standard.extend(item.lines(mi));
            }
        }
        limits.splice(boundary..boundary, standard);
        limits
    };
    proxy::rename_rules(spec, &mut limits)?;
    let terminal = proxy::exported(spec, &spec.terminal)?;
    let mut proxies = vec![];
    for (node, name) in nodes.iter().zip(names) {
        let address = field(node, "address")?;
        ensure(
            address
                .bytes()
                .all(|c| c.is_ascii_alphanumeric() || b".:-".contains(&c)),
            BAD,
        )?;
        proxies.push(json!({"type":"ss","server":address,"name":name,"port":node["port"],"password":credential,"cipher":"aes-128-gcm","udp":true}));
    }
    if mi {
        limits.push(format!("MATCH,{terminal}"));
        let selectors = groups
            .into_iter()
            .map(|(name, ty, list)| {
                let mut obj = json!({"name":name,"type":ty,"proxies":list});
                if ty == "fallback" {
                    obj["url"] = json!("https://cp.cloudflare.com/generate_204");
                    obj["interval"] = json!(600);
                }
                obj
            })
            .collect::<Vec<_>>();
        let selectors = if let Some(layout) = resolved {
            let mut cfg = proxy::config(layout, true)?;
            if limits.iter().any(|s| s.ends_with(",Advertising")) {
                cfg.as_array_mut().ok_or(BAD)?.push(json!({"name":"Advertising","type":"select","proxies":if spec.ad_block{["REJECT","PASS"]}else{["PASS","REJECT"]}}));
            }
            cfg
        } else {
            json!(selectors)
        };
        let mut cfg = json!({"mode":"rule","allow-lan":false,"proxies":proxies,"proxy-groups":selectors,"rule-providers":providers,"rules":limits,
   "profile":{"store-selected":true,"store-fake-ip":true},
   "dns":{"enable":true,"enhanced-mode":"fake-ip","nameserver":["https://1.1.1.1/dns-query","https://8.8.8.8/dns-query"]},
   "sniffer":{"enable":spec.sniff,"override-destination":false,"sniff":{"HTTP":{"ports":[80]},"TLS":{"ports":[443]},"QUIC":{"ports":[443]}}}});
        if let Some(d) = &spec.distribution {
            publication::settings::mihomo(&mut cfg, d)?;
        }
        Ok(Document {
            body: serde_yaml_ng::to_string(&cfg).map_err(|_| DOWN)?,
            format: "yaml".into(),
            node_count: nodes.len(),
            rule_count: limits.len(),
        })
    } else {
        let mut out =
            String::from("[General]\nipv6 = false\nudp-policy-not-supported-behaviour = REJECT\n");
        if let Some(d) = &spec.distribution {
            publication::settings::shadow(&mut out, d)?;
        } else if let Some(dns) = &spec.profile().dns {
            out.push_str(&format!("dns-server = {}\ndirect-dns-server = {}\nproxy-dns-server = {}\ndns-direct-system = false\ndns-direct-fallback-proxy = false\n",dns.remote.join(","),dns.direct.join(","),dns.direct.join(",")));
        }
        out.push_str("\n[Proxy]\n");
        for p in proxies {
            let address = field(&p, "server")?;
            let addr = if address.contains(':') {
                format!("[{address}]")
            } else {
                address.into()
            };
            out.push_str(&format!(
                "{} = ss,{addr},{},password={credential},method=aes-128-gcm,udp=1\n",
                field(&p, "name")?,
                p["port"]
            ));
        }
        if let Some(layout) = resolved {
            out.push('\n');
            out.push_str(proxy::config(layout, false)?.as_str().ok_or(BAD)?);
        } else {
            out.push_str("\n[Proxy Group]\n");
        }
        for (name, ty, list) in groups {
            let suffix = if ty == "fallback" {
                ",interval=600,timeout=5,url=https://cp.cloudflare.com/generate_204"
            } else {
                ""
            };
            out.push_str(&format!("{name} = {ty},{}{suffix}\n", list.join(",")));
        }
        out.push_str("\n[Rule]\n");
        out.push_str(&limits.join("\n"));
        let end = if resolved.is_none()
            && spec.policy.is_none()
            && compiled.report["adaptations"]["terminal"]
                .as_i64()
                .unwrap_or_default()
                > 0
        {
            scoped(spec.sources.last().ok_or(BAD)?.id, &spec.terminal)
        } else {
            terminal.to_owned()
        };
        out.push_str(&format!("\nFINAL,{end},dns-failed\n"));
        Ok(Document {
            body: out,
            format: "conf".into(),
            node_count: nodes.len(),
            rule_count: limits.len() + 1,
        })
    }
}

fn provider_spec(url: &str) -> V {
    json!({"type":"http","behavior":"classical","format":"yaml","interval":86400,"url":url,"path":format!("./rules/{}.yaml",hash(url)),"proxy":"DIRECT"})
}
pub(super) fn udp(mi: bool, condition: &str) -> String {
    if mi {
        format!("AND,((NETWORK,udp),({condition})),REJECT")
    } else {
        format!("AND,((PROTOCOL,UDP),({condition})),REJECT-NO-DROP")
    }
}
