//! Classify a physical legacy input once for approval and for attribution.
//! Never infer a source from the basename of an arbitrary nested file.
use super::*;
pub const META: &str = "MetaCubeX/meta-rules-dat";
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Material {
    Proxy,
    Community,
    Overlaid,
    Black,
    Tracker,
    Gfw,
    Global,
    Unlicensed,
    Windows,
    Dns,
    Standard,
    Bgp,
    GeoLite,
    V2,
    Unknown,
}
pub fn physical(o: &Origin, path: &str) -> String {
    if o.single() {
        o.path.clone()
    } else {
        format!("{}/{path}", o.path)
    }
}
pub fn material(file: &str) -> Material {
    use Material::*;
    if file == "resouces/proxy.txt" {
        return Proxy;
    }
    let Some((dir, leaf)) = file.rsplit_once('/') else {
        return Unknown;
    };
    let Some((key, "list" | "yaml" | "yml")) = leaf.rsplit_once('.') else {
        return Unknown;
    };
    match dir {
        "geo/geosite/classical" => match key {
            "cn"
            | "microsoft"
            | "steam@cn"
            | "category-netdisk-!cn"
            | "category-companies"
            | "category-games-!cn@cn"
            | "category-games@cn"
            | "category-entertainment@cn" => Overlaid,
            "onedrive" | "httpdns" => Black,
            "tracker" => Tracker,
            "geolocation-!cn" => Global,
            "gfw" => Gfw,
            "sharepoint" | "biliintl" => Unlicensed,
            "win-spy" | "win-update" | "win-extra" => Windows,
            "apple-cn" | "google-cn" => Dns,
            "category-dev" | "steam" | "private" | "category-games" => Community,
            _ if shared::routing::plan::sites().contains(key) => Community,
            _ => Unknown,
        },
        "geo/geoip/classical" => match key {
            "cn" | "cn-without-bgp" => Bgp,
            "private" | "tor" | "cloudfront" => Standard,
            "telegram" | "twitter" | "facebook" | "google" | "netflix" | "cloudflare" => GeoLite,
            _ => Unknown,
        },
        "geo-lite/geosite/classical" => match key {
            "biliintl" => Unlicensed,
            "ehentai" | "private" => V2,
            "abema" | "apple" | "applemusic" | "bilibili" | "bahamut" | "cn" | "cloudflare"
            | "google" | "github" | "microsoft" | "netflix" | "openai" | "onedrive" | "pixiv"
            | "proxy" | "spotify" | "telegram" | "twitter" | "tiktok" | "youtube"
            | "proxymedia" => Black,
            _ => Unknown,
        },
        _ => Unknown,
    }
}
/// Contributors to the physical mixed files, not alternative sync URLs.
pub fn upstream(file: &str) -> Option<&'static str> {
    if material(file) == Material::Unknown {
        return None;
    }
    Some(match file.rsplit_once('.')?.0 {
        "geo/geosite/classical/category-netdisk-!cn"
        | "geo/geosite/classical/category-companies"
        | "geo/geosite/classical/microsoft"
        | "geo/geosite/classical/onedrive" => {
            "blackmatrix7/ios_rule_script · rule/Clash/OneDrive/OneDrive.list"
        }
        "geo/geosite/classical/category-games-!cn@cn"
        | "geo/geosite/classical/category-games@cn"
        | "geo/geosite/classical/category-entertainment@cn"
        | "geo/geosite/classical/steam@cn" => {
            "blackmatrix7/ios_rule_script · rule/Clash/SteamCN/SteamCN.list"
        }
        "geo-lite/geosite/classical/cn" => {
            "blackmatrix7/ios_rule_script · rule/Clash/China/China_Domain.yaml"
        }
        "geo/geosite/classical/cn" => {
            "blackmatrix7/ios_rule_script · rule/Clash/ChinaMax/ChinaMax_Domain.txt"
        }
        _ => return None,
    })
}

pub fn identified(o: &Origin, relative: &str) -> bool {
    let file = physical(o, relative);
    if o.repo.eq_ignore_ascii_case(META) {
        return material(&file) != Material::Unknown;
    }
    // Mixed legacy repositories can also be registered at an ancestor
    // directory. An explicit grant cannot supply missing attribution.
    shared::routing::registry::KNOWN
        .iter()
        .any(|r| r[1].eq_ignore_ascii_case(&o.repo) && r[3] == file)
}
#[test]
fn scope_and_encoding() {
    for ext in ["list", "yml", "yaml"] {
        for k in [
            "category-netdisk-!cn",
            "category-companies",
            "category-games-!cn@cn",
            "category-games@cn",
            "category-entertainment@cn",
        ] {
            assert_eq!(
                material(&format!("geo/geosite/classical/{k}.{ext}")),
                Material::Overlaid
            )
        }
        assert_eq!(
            material(&format!("geo-lite/geosite/classical/cn.{ext}")),
            Material::Black
        );
        for path in [
            "geo/geosite/classical/private/cn",
            "geo-lite/geoip/classical/random",
            "geo/geoip/classical/unknown",
        ] {
            assert_eq!(material(&format!("{path}.{ext}")), Material::Unknown)
        }
    }
}
