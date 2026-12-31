use crate::domain::*;
use base64::{
    Engine,
    engine::general_purpose::{STANDARD, URL_SAFE_NO_PAD},
};
pub fn detect(agent: &str) -> &'static str {
    let ua = agent.to_lowercase();
    for (k, v) in [
        ("stash", "stash"),
        ("sing-box", "singbox"),
        ("mihomo", "clashmeta"),
        ("clash.meta", "clashmeta"),
        ("clash", "clash"),
        ("quantumult", "quantumultx"),
        ("shadowrocket", "shadowrocket"),
        ("surge", "surge"),
        ("loon", "loon"),
        ("surfboard", "surfboard"),
        ("shadowsocks", "shadowsocks"),
    ] {
        if ua.contains(k) {
            return v;
        }
    }
    "general"
}
pub fn render(fmt: &str, nodes: &[V], pass: &str, used: i64, quota: i64) -> Result<String> {
    ensure(!nodes.is_empty(), MISSING)?;
    let mut values = vec![];
    let mut lines = vec![];
    let method = "aes-128-gcm";
    for n in nodes {
        let name = key(n, "name")?;
        let address = string(n, "address")?;
        let port = num(n, "port")?;
        let endpoint = if address.contains(':') {
            format!("[{address}]")
        } else {
            address.to_owned()
        };
        match fmt{
"clash"|"clashmeta"|"stash"=>values.push(json!({"name":name,"type":"ss","server":address,"port":port,"cipher":method,"password":pass,"udp":true})),
"singbox"=>values.push(json!({"type":"shadowsocks","tag":name,"server":address,"server_port":port,"method":method,"password":pass})),
"shadowsocks"=>values.push(json!({"id":n["id"],"remarks":name,"server":address,"server_port":port,"method":method,"password":pass})),
"surge"|"surfboard"=>lines.push(format!("{name} = ss, {address}, {port}, encrypt-method={method}, password={pass}")),
"loon"=>lines.push(format!("{name}=Shadowsocks,{address},{port},{method},{pass},fast-open=false,udp=true")),
"quantumultx"|"quantumultx64"=>lines.push(format!("shadowsocks={endpoint}:{port}, method={method}, password={pass}, tag={name}")),
"general"|"shadowrocket"=>lines.push(format!("ss://{}@{endpoint}:{port}#{name}",URL_SAFE_NO_PAD.encode(format!("{method}:{pass}")))),
_=>return Err(BAD)
}
    }
    let lines = lines.join("\n");
    let mut group = "Proxy".to_owned();
    while nodes.iter().any(|n| n["name"] == group) {
        group.push('_')
    }
    Ok(match fmt{
"clash"|"clashmeta"|"stash"=>json!({"mode":"rule","proxies":values,"proxy-groups":[{"name":group,"type":"select","proxies":nodes.iter().map(|n|&n["name"]).collect::<Vec<_>>()}],"rules":[format!("MATCH,{group}")]}).to_string(),
"singbox"=>json!({"outbounds":values}).to_string(),
"shadowsocks"=>json!({"version":1,"servers":values,"bytes_used":used,"bytes_remaining":if quota>0{Some((quota-used).max(0))}else{None}}).to_string(),
"surge"|"surfboard"=>format!("[Proxy]\n{lines}\n"),
"quantumultx"|"loon"=>lines,
_=>STANDARD.encode(lines)})
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn stash_has_priority() {
        assert_eq!(detect("Stash/2.x Clash"), "stash")
    }
    #[test]
    fn ipv6_and_groups() {
        let nodes = json!([{"name":"Proxy","address":"::1","port":80},{"name":"b","address":"example.org","port":444}]);
        let list = nodes.as_array().unwrap();
        assert!(
            render("quantumultx", list, "p", 0, 0)
                .unwrap()
                .starts_with("shadowsocks=[::1]:80")
        );
        let config: V = serde_json::from_str(&render("stash", list, "p", 0, 0).unwrap()).unwrap();
        assert_eq!(config["proxy-groups"][0]["proxies"], json!(["Proxy", "b"]));
        assert_eq!(config["rules"][0], "MATCH,Proxy_")
    }
}
