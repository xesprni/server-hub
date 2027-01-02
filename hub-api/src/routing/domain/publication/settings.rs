use super::*;

pub(in crate::routing::domain) fn mihomo(config: &mut V, d: &Distribution) -> Result<()> {
    let dns = d.profile.dns.as_ref().ok_or(BAD)?;
    let mut policy = json!({});
    if !d.dns.is_empty() {
        let ids = d
            .dns
            .iter()
            .map(|p| d.aliases[p].as_str())
            .collect::<Vec<_>>()
            .join(",");
        policy[format!("rule-set:{ids}")] = json!(dns.direct);
    }
    for condition in &d.profile.direct_conditions {
        if let Some(name) = condition.strip_prefix("DOMAIN,") {
            policy[name] = json!(dns.direct);
        }
    }
    config["mixed-port"] = json!(7890);
    config["proxy-providers"] = json!({});
    config["ipv6"] = json!(false);
    config["log-level"] = json!("info");
    config["dns"] = json!({"enable":true,"ipv6":false,"enhanced-mode":"fake-ip","listen":"127.0.0.1:1053",
        "fake-ip-range":"198.18.0.1/16","respect-rules":true,"default-nameserver":["223.5.5.5","119.29.29.29"],
        "direct-nameserver":["system"],"direct-nameserver-follow-policy":true,
        "proxy-server-nameserver":dns.direct,"nameserver":dns.remote,"nameserver-policy":policy,
        "fake-ip-filter":["*.lan","*.local","localhost","+.pool.ntp.org","time.*.com","ntp.*.com","msftconnecttest.com","msftncsi.com"]});
    config["sniffer"]["force-dns-mapping"] = json!(true);
    config["sniffer"]["parse-pure-ip"] = json!(true);
    config["sniffer"]["sniff"]["HTTP"]["ports"] = json!([80, "8080-8880"]);
    config["sniffer"]["sniff"]["TLS"]["ports"] = json!([443, "8443"]);
    Ok(())
}

pub(in crate::routing::domain) fn shadow(out: &mut String, d: &Distribution) -> Result<()> {
    let dns = d.profile.dns.as_ref().ok_or(BAD)?;
    let remote = dns
        .remote
        .iter()
        .map(|s| format!("{}#proxy", s.trim_end_matches("#proxy")))
        .collect::<Vec<_>>()
        .join(",");
    let direct = dns.direct.join(",");
    out.push_str(&format!("block-quic = always-allow\ndns-server = {remote}\ndirect-dns-server = {direct}\nproxy-dns-server = {direct}\nfallback-dns-server = {remote}\ndns-direct-system = false\ndns-direct-fallback-proxy = false\n"));
    out.push_str("always-real-ip = *.lan,*.local,localhost,pool.ntp.org,*.pool.ntp.org,time.*.com,ntp.*.com,msftconnecttest.com,msftncsi.com\n");
    Ok(())
}
