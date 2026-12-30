use crate::domain::*;
use base64::{
    Engine,
    engine::general_purpose::{STANDARD, URL_SAFE_NO_PAD},
};
pub fn detect(agent: &str) -> &'static str {
    let ua = agent.to_lowercase();
    for (k, v) in [
        ("sing-box", "singbox"),
        ("mihomo", "clashmeta"),
        ("clash.meta", "clashmeta"),
        ("clash", "clash"),
        ("quantumult", "quantumultx"),
        ("shadowrocket", "shadowrocket"),
        ("stash", "stash"),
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
        match fmt{
"clash"|"clashmeta"|"stash"=>values.push(json!({"name":name,"type":"ss","server":address,"port":port,"cipher":method,"password":pass,"udp":true})),
"singbox"=>values.push(json!({"type":"shadowsocks","tag":name,"server":address,"server_port":port,"method":method,"password":pass})),
"shadowsocks"=>values.push(json!({"id":n["id"],"remarks":name,"server":address,"server_port":port,"method":method,"password":pass})),
"surge"|"surfboard"=>lines.push(format!("{name} = ss, {address}, {port}, encrypt-method={method}, password={pass}")),
"loon"=>lines.push(format!("{name}=Shadowsocks,{address},{port},{method},{pass},fast-open=false,udp=true")),
"quantumultx"=>lines.push(format!("shadowsocks={address}:{port}, method={method}, password={pass}, tag={name}")),
"general"|"shadowrocket"=>lines.push(format!("ss://{}@{address}:{port}#{name}",URL_SAFE_NO_PAD.encode(format!("{method}:{pass}")))),
_=>return Err(BAD)
}
    }
    let lines = lines.join("\n");
    Ok(match fmt{
"clash"|"clashmeta"|"stash"=>json!({"mode":"rule","proxies":values,"rules":[format!("MATCH,{}",key(&nodes[0],"name")?)]}).to_string(),
"singbox"=>json!({"outbounds":values}).to_string(),
"shadowsocks"=>json!({"version":1,"servers":values,"bytes_used":used,"bytes_remaining":if quota>0{Some((quota-used).max(0))}else{None}}).to_string(),
"surge"|"surfboard"=>format!("[Proxy]\n{lines}\n"),
"loon"=>lines,
_=>STANDARD.encode(lines)})
}
