//! First-match routing. The plan stores paths of inputs, never a download URL.
use super::{
    CATALOG, groups,
    registry::{self, NETWORKS},
};
use serde_json::{Value as V, json};
use std::collections::{BTreeMap, BTreeSet};
pub const AD_LIST: &str = "local/sites/category-ads-all";

fn native(alias: &str) -> String {
    match alias {
        "site-telegram" | "site-douban" | "site-zhihu" | "site-tiktok" | "service-linuxdo" => {
            alias.split_once('-').unwrap().1.into()
        }
        "ip-private" => "local/networks/special-use".into(),
        "ip-cn" => registry::CHINA.into(),
        "site-cursor" => CATALOG.path("cursor"),
        "category-ai" => "local/routing/ai".into(),
        "category-finance" => "local/routing/category-finance".into(),
        "service-openai" => "local/routing/openai".into(),
        "service-claude" => "local/routing/claude".into(),
        _ => {
            let (kind, key) = alias.split_once('-').unwrap();
            match kind {
                "ip" => format!(
                    "asn/{}",
                    NETWORKS.iter().find(|(group, _)| group == key).unwrap().1[0]
                ),
                "site" if matches!(key, "cn" | "geolocation-!cn" | "microsoft") => key.into(),
                "site" => format!("local/sites/{key}"),
                "dns" => format!("dns/{}", native(key)),
                "service" | "category" => CATALOG.path(key),
                _ => unreachable!(),
            }
        }
    }
}
fn sequence(mi: bool) -> Vec<(String, &'static str)> {
    let mut order = vec![];
    let mut add = |names: &str, target| {
        order.extend(names.split_whitespace().map(|s| (s.to_owned(), target)))
    };
    if mi {
        add("site-category-ads-all", "AdChoice");
    }
    add("site-private ip-private", "DIRECT");
    add("service-claude", "Claude");
    add("service-openai", "OpenAI");
    add("service-ibkr category-finance-proxy site-paypal", "Finance");
    add("site-telegram ip-telegram", "Media");
    add("site-apple", "Apple");
    add("category-finance service-linuxdo", "DirectFirst");
    add("site-cn site-oracle", "DIRECT");
    add("category-ai", "AI");
    add(
        "site-youtube site-netflix site-disney site-hbo site-spotify site-twitter site-facebook",
        "Media",
    );
    add(
        "site-amazon site-sony site-nintendo site-epicgames site-steam@cn",
        "DIRECT",
    );
    add("site-steam", "Default");
    add("site-category-games", "DIRECT");
    add("site-github", "Default");
    add("site-microsoft", "DIRECT");
    add("site-google", "Google");
    add(
        "site-bilibili site-netease site-baidu site-douban site-tencent site-sina site-zhihu site-xiaohongshu site-douyin",
        "DIRECT",
    );
    add("site-tiktok ip-facebook ip-twitter", "Media");
    add("ip-google", "Google");
    add("ip-cn", "DIRECT");
    add("site-geolocation-!cn", "Final");
    order
}
fn paths(keys: &str) -> Vec<String> {
    keys.split_whitespace().map(native).collect()
}

fn exceptions() -> Vec<V> {
    let mut result = vec![];
    for (target, hosts) in [
        (
            "OpenAI",
            "browser-intake-datadoghq.com rum.browser-intake-datadoghq.com o33249.ingest.sentry.io o33249.ingest.us.sentry.io openai.qualtrics.com",
        ),
        (
            "Claude",
            "browser-intake-us5-datadoghq.com http-intake.logs.us5.datadoghq.com",
        ),
    ] {
        result.extend(
            hosts
                .split_whitespace()
                .map(|s| json!({"condition":format!("DOMAIN,{s}"),"target":target})),
        );
    }
    result
}
fn profile(mi: bool) -> V {
    let mut before = vec![];
    for (kind, target, hosts) in [
        ("DOMAIN", "DIRECT", "ecomuser.snssdk.com is.snssdk.com"),
        ("DOMAIN-SUFFIX", "AI", "cursorvm.com"),
        ("DOMAIN-SUFFIX", "DIRECT", "oraclecloudapps.com"),
        ("DOMAIN", "DIRECT", "oracle.sc.omtrdc.net"),
        ("DOMAIN-SUFFIX", "DIRECT", "duolingo.com duolingo.cn"),
        ("DOMAIN-SUFFIX", "DirectFirst", "linuxdo.org"),
        ("DOMAIN-SUFFIX", "Default", "browserleaks.com"),
    ] {
        before.extend(hosts.split_whitespace().map(|host|json!({"condition":format!("{kind},{host}"),"target":target,"udp":mi&&target=="Default"})));
    }
    let relay = "mask.icloud.com mask-h2.icloud.com mask-api.icloud.com apple-relay.cloudflare.com apple-relay.fastly-edge.com cp4.cloudflare.com apple-relay.apple.com";
    let bypass = relay
        .split_whitespace()
        .map(|s| json!({"condition":format!("DOMAIN,{s}"),"target":"Apple","udp":mi}))
        .collect::<Vec<_>>();
    json!({"source":"ServerHub/native","revision":"native-composition-3","license":"per-source",
        "ads":if mi{AD_LIST}else{""},"exceptions":exceptions(),"before":before,"bypass":bypass,
        "guards":[{"condition":"DOMAIN-KEYWORD,stun","target":"REJECT"},{"condition":"DST-PORT,3478","target":"REJECT","udpOnly":true}],
        "directConditions":["DOMAIN,ecomuser.snssdk.com","DOMAIN,is.snssdk.com"],
        "rejectConditions":["DOMAIN-SUFFIX,claude.app","DOMAIN-SUFFIX,cursorvm.com","DOMAIN-SUFFIX,browserleaks.com"],
        "omit":{(native("site-cn")):["DOMAIN-SUFFIX,browserleaks.com"]},
        "dns":{"direct":["tls://223.5.5.5:853","https://doh.pub/dns-query"],"remote":["https://1.1.1.1/dns-query","https://8.8.8.8/dns-query"]}})
}

pub fn build(mi: bool, ids: &BTreeMap<String, i64>) -> V {
    let community = ids["data"];
    let mut unions = BTreeMap::new();
    let mut selected = BTreeMap::<i64, Vec<V>>::new();
    let mut aliases = BTreeMap::new();
    let mut extra = BTreeMap::new();
    let mut order = vec![];
    let mut dns = vec![];
    let mut no_resolve = vec![];
    let mut routes = sequence(mi);
    if mi {
        routes.extend([
            ("dns-site-cn".into(), "DIRECT"),
            ("dns-site-private".into(), "DIRECT"),
        ]);
        for service in &CATALOG.services {
            let id = format!("service-{}", service.key);
            if !routes.iter().any(|(alias, _)| alias == &id) {
                extra.insert(id, CATALOG.path(&service.key));
            }
        }
        for id in [
            "site-category-ai-!cn",
            "site-anthropic",
            "site-openai",
            "site-google-gemini",
            "site-github-copilot",
            "site-cursor",
            "category-telemetry",
        ] {
            extra.insert(id.to_owned(), native(id));
        }
    }
    for (alias, target) in routes {
        let path = native(&alias);
        let source = if path.starts_with("asn/") || path == registry::CHINA {
            ids[&path]
        } else {
            community
        };
        let inline = matches!(alias.as_str(), "service-claude" | "category-ai");
        let inputs = if alias == "site-cn" || alias == "dns-site-cn" {
            vec![registry::ACCELERATED.to_owned()]
        } else if inline {
            NETWORKS
                .iter()
                .find(|(name, _)| name == "anthropic")
                .unwrap()
                .1
                .iter()
                .map(|n| format!("asn/{n}"))
                .collect()
        } else if let Some(key) = alias.strip_prefix("ip-")
            && let Some((_, group)) = NETWORKS.iter().find(|(service, _)| service == key)
        {
            group.iter().skip(1).map(|id| format!("asn/{id}")).collect()
        } else {
            vec![]
        };
        if !inputs.is_empty() {
            let parts = inputs
                .into_iter()
                .map(|path| {
                    let id = ids[&path];
                    selected.entry(id).or_default();
                    if inline {
                        json!({"sourceId":id,"path":path,"inline":true})
                    } else {
                        json!({"sourceId":id,"path":path})
                    }
                })
                .collect::<Vec<_>>();
            unions.insert(alias.clone(), parts);
        }
        if alias.starts_with("ip-") && alias != "ip-cn" {
            no_resolve.push(path.clone());
        }
        if alias.starts_with("dns-") {
            dns.push(path.clone());
        } else {
            order.push(path.clone());
        }
        selected
            .entry(source)
            .or_default()
            .push(json!({"path":path,"target":target,"enabled":true}));
        assert!(aliases.insert(path, alias).is_none());
    }
    let extra = extra
        .into_iter()
        .map(|(alias, path)| (alias, json!({"sourceId":community, "path":path})))
        .collect::<BTreeMap<_, _>>();
    let sources = selected
        .into_iter()
        .map(|(id, items)| json!({"id":id,"items":items}))
        .collect::<Vec<_>>();
    let ip = CATALOG
        .services
        .iter()
        .find(|s| s.key == "claude")
        .unwrap()
        .append
        .iter()
        .filter(|s| s.starts_with("IP-"))
        .collect::<Vec<_>>();
    let addresses = paths("service-claude category-ai")
        .into_iter()
        .map(|key| (key, &ip))
        .collect::<BTreeMap<_, _>>();
    json!({"client":if mi{"mihomo"}else{"shadowrocket"},"mode":"hybrid","sniff":mi,"terminal":"Final","sources":sources,"proxyGroups":groups::selectors(mi),
        "distribution":{"combine":unions,"selectSubscription":true,"profile":profile(mi),"aliases":aliases,"extra":extra,"addresses":addresses,"noResolve":no_resolve,"dns":dns,
          "terminalSet":if mi{String::new()}else{native("site-geolocation-!cn")}},
        "policy":{"order":order,"early":[],"reject":paths("service-claude service-ibkr category-ai site-google ip-google"),
        "direct":paths("site-cn site-bilibili site-netease site-baidu site-douban site-tencent site-sina site-zhihu site-xiaohongshu site-douyin ip-cn")}})
}

pub fn module(community: i64) -> V {
    let guards = exceptions()
        .into_iter()
        .map(|v| v["condition"].clone())
        .collect::<Vec<_>>();
    json!({"client":"shadowrocket","mode":"manual","terminal":"REJECT","moduleExceptions":guards,
        "sources":[{"id":community,"items":[{"path":AD_LIST,"target":"REJECT","enabled":true}]}]})
}
pub fn sample_ids() -> BTreeMap<String, i64> {
    registry::SOURCES
        .iter()
        .enumerate()
        .map(|(i, r)| (r[3].clone(), i as i64 + 1))
        .collect()
}
pub fn sites() -> BTreeSet<String> {
    let spec = build(true, &sample_ids());
    let d = &spec["distribution"];
    d["aliases"]
        .as_object()
        .unwrap()
        .keys()
        .map(String::as_str)
        .chain(
            d["extra"]
                .as_object()
                .unwrap()
                .values()
                .map(|v| v["path"].as_str().unwrap()),
        )
        .filter_map(|path| path.strip_prefix("local/sites/").map(str::to_owned))
        .collect()
}

#[test]
fn closed_inputs() {
    assert_eq!(sites().len(), 33);
    let ids = sample_ids();
    for mi in [true, false] {
        let s = build(mi, &ids);
        let d = &s["distribution"];
        let aliases = d["aliases"].as_object().unwrap();
        let extras = d["extra"].as_object().unwrap();
        assert_eq!(aliases.len(), if mi { 50 } else { 47 });
        assert_eq!(extras.len(), if mi { 29 } else { 0 });
        assert!(
            extras
                .values()
                .all(|e| e["sourceId"] == 1 && e["path"].as_str().unwrap().starts_with("local/"))
        );
        let sources = s["sources"].as_array().unwrap();
        assert_eq!(sources.len(), ids.len());
        assert_eq!(
            d["combine"].as_object().unwrap().len(),
            if mi { 8 } else { 7 }
        );
        for source in sources {
            let id = &source["id"];
            assert!(
                !source["items"].as_array().unwrap().is_empty()
                    || d["combine"].as_object().unwrap().values().any(|v| v
                        .as_array()
                        .unwrap()
                        .iter()
                        .any(|x| x["sourceId"] == *id))
            );
        }
        assert!(
            d["noResolve"]
                .as_array()
                .unwrap()
                .iter()
                .all(|p| p != registry::CHINA)
        );
        assert!(!s.to_string().contains("IP-ASN"));
    }
}
