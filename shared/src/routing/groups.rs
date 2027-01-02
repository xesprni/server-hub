//! Construct client selectors from a single vocabulary of locations.
use serde_json::{Value as V, json};

struct Region {
    code: &'static str,
    name: &'static str,
    aliases: &'static str,
    words: &'static str,
}
const REGIONS: [Region; 6] = [
    Region {
        code: "HK",
        name: "香港",
        aliases: "HKG",
        words: "香港 Hong_Kong 🇭🇰",
    },
    Region {
        code: "TW",
        name: "台湾",
        aliases: "TWN",
        words: "台湾 台灣 臺灣 台北 臺北 台中 臺中 新北 彰化 Taiwan Taipei Taichung 🇹🇼",
    },
    Region {
        code: "JP",
        name: "日本",
        aliases: "JPN",
        words: "日本 东京 東京 大阪 Japan Tokyo Osaka 🇯🇵",
    },
    Region {
        code: "SG",
        name: "新加坡",
        aliases: "SGP",
        words: "新加坡 狮城 獅城 Singapore 🇸🇬",
    },
    Region {
        code: "KR",
        name: "韩国",
        aliases: "KOR",
        words: "韩国 韓國 首尔 首爾 春川 Korea Seoul Chuncheon 🇰🇷",
    },
    Region {
        code: "US",
        name: "美国",
        aliases: "USA",
        words: "美国 美國 美西 美东 美東 洛杉矶 洛杉磯 西雅图 西雅圖 纽约 紐約 芝加哥 凤凰城 鳳凰城 圣何塞 聖荷西 United_States Los_Angeles San_Jose Seattle New_York Chicago Phoenix 🇺🇸",
    },
];
impl Region {
    fn pattern(&self) -> String {
        // Codes are bounded by non-letters, unlike names and cities.
        let code = if self.aliases == "USA" {
            "USA?".to_owned()
        } else {
            format!("(?:{}|{})", self.code, self.aliases)
        };
        let labels = self.words.replace(' ', "|").replace('_', "[ -]?");
        format!("{labels}|(?:^|[^a-z]){code}(?:[^a-z]|$)")
    }
}
fn member(key: &str) -> V {
    if matches!(key, "PASS" | "REJECT" | "DIRECT" | "PROXY") {
        json!({"kind":"builtin","value":key})
    } else {
        json!({"kind":"group","groupId":key})
    }
}
fn location(
    id: &str,
    name: &str,
    automatic: bool,
    mi: bool,
    include: &str,
    exclude: Option<&str>,
) -> V {
    // Static members precede every included node in Mihomo. These
    // selectors have no fixed exit. The renderer handles an empty match.
    let members = [
        json!({"kind":"filter","field":"name","mode":"regex","include":[include],
                         "exclude":exclude.into_iter().collect::<Vec<_>>(),"sort":"id-asc"}),
    ];
    let mut probe = json!({});
    if automatic {
        probe = json!({"intervalSeconds":600,"url":"https://cp.cloudflare.com/generate_204"});
        if !mi {
            probe["timeoutMs"] = json!(5000);
        }
    }
    json!({"id":id,"name":name,"type":if automatic{"fallback"}else{"select"},"members":members,"probe":probe,"includeAll":true})
}

pub(super) fn selectors(mi: bool) -> Vec<V> {
    let mut outlets = vec![];
    let mut locations = vec![];
    let mut filters = vec![];
    for r in REGIONS {
        let expr = r.pattern();
        let name = format!("{}节点", r.name);
        let re = format!("(?i){expr}");
        filters.push(expr);
        outlets.push(member(r.code));
        locations.push(location(r.code, &name, mi, mi, &re, None));
        if !mi {
            let key = format!("{}Fallback", r.code);
            outlets.push(member(&key));
            locations.push(location(
                &key,
                &format!("{name} · 自动切换"),
                true,
                false,
                &re,
                None,
            ));
        }
    }
    outlets.push(member("Other"));
    locations.push(location(
        "Other",
        "其他地区",
        false,
        mi,
        ".*",
        Some(&format!("(?i){}", filters.join("|"))),
    ));
    locations.push(location("All", "全部节点", false, mi, ".*", None));
    let mut groups = vec![];
    for (key, name) in [
        ("Default", "默认代理"),
        ("AI", "AI"),
        ("OpenAI", "OpenAI"),
        ("Claude", "Claude"),
        ("Google", "Google"),
        ("Media", "影音社交"),
        ("DirectFirst", "优先直连"),
        ("Finance", "金融·代理"),
        ("Final", "兜底"),
        ("Apple", "Apple"),
    ] {
        let mut members = vec![];
        let direct = matches!(key, "Apple" | "DirectFirst");
        if key == "Default" {
            if !mi {
                members.push(member("PROXY"));
            }
            members.push(member("All"));
        } else {
            if direct {
                members.push(member("DIRECT"));
            }
            if matches!(key, "OpenAI" | "Claude") {
                members.push(member("AI"));
            }
            members.push(member("Default"));
        }
        members.extend_from_slice(&outlets);
        if key != "Default" {
            members.push(member("All"));
            if !direct {
                members.push(member("DIRECT"));
            }
        }
        members.push(member("REJECT"));
        groups.push(json!({"id":key,"name":name,"type":"select","members":members}));
    }
    if mi {
        groups.push(json!({"id":"AdChoice","name":"广告拦截","type":"select","members":[member("PASS"),member("REJECT")]}));
    }
    groups.extend(locations);
    groups
}
