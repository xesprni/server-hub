use super::*;

#[derive(Default, Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Probe {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub lazy: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub strategy: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub url: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub interval_seconds: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub timeout_ms: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tolerance_ms: Option<u32>,
}
fn public_url(raw: &str) -> bool {
    if raw.len() > 512
        || !raw.starts_with("https://")
        || raw
            .bytes()
            .any(|c| !(33..=126).contains(&c) || b",;#@\\\"'".contains(&c))
    {
        return false;
    }
    let Ok(url) = url::Url::parse(raw) else {
        return false;
    };
    let Some(url::Host::Domain(host)) = url.host() else {
        return false;
    };
    let Some((_, zone)) = host.rsplit_once('.') else {
        return false;
    };
    url.username().is_empty()
        && url.password().is_none()
        && url.fragment().is_none()
        && !matches!(
            zone,
            "home" | "lan" | "local" | "internal" | "localhost" | "invalid" | "onion" | "arpa"
        )
        && host.split('.').all(|label| {
            !label.is_empty()
                && label.len() <= 63
                && !label.starts_with('-')
                && !label.ends_with('-')
                && label
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b == b'-')
        })
        && zone.bytes().all(|b| b.is_ascii_alphabetic())
        && zone.len() >= 2
}
impl Probe {
    pub fn effective(
        &self,
        defaults: &Probe,
        mi: bool,
        kind: &str,
    ) -> std::result::Result<V, &'static str> {
        let automatic = kind != "select";
        let test = kind == "url-test";
        if self.lazy.is_some() && (!mi || !automatic)
            || self.strategy.as_ref().is_some_and(|s| {
                !mi || kind != "load-balance"
                    || !matches!(
                        s.as_str(),
                        "consistent-hashing" | "round-robin" | "sticky-sessions"
                    )
            })
        {
            return Err("unsupported-strategy");
        }
        if !automatic
            && (self.url.is_some()
                || self.interval_seconds.is_some()
                || self.timeout_ms.is_some()
                || self.tolerance_ms.is_some())
        {
            return Err("manual-probe");
        }
        if self.tolerance_ms.is_some() && (!test || !mi) || !mi && defaults.tolerance_ms.is_some() {
            return Err("unsupported-tolerance");
        }
        let url = self
            .url
            .as_ref()
            .or(defaults.url.as_ref())
            .map_or("https://cp.cloudflare.com/generate_204", String::as_str);
        let interval = self
            .interval_seconds
            .or(defaults.interval_seconds)
            .unwrap_or(600);
        let timeout = self.timeout_ms.or(defaults.timeout_ms).unwrap_or(5000);
        let tolerance = self.tolerance_ms.or(defaults.tolerance_ms).unwrap_or(50);
        if !public_url(url) {
            return Err("probe-url");
        }
        if !(30..=86400).contains(&interval) {
            return Err("probe-interval");
        }
        if !(1000..=60000).contains(&timeout) || timeout >= interval * 1000 {
            return Err("probe-timeout");
        }
        if !mi && !timeout.is_multiple_of(1000) {
            return Err("whole-seconds");
        }
        if tolerance > 10000 {
            return Err("probe-tolerance");
        }
        if !automatic {
            return Ok(V::Null);
        }
        let mut v =
            json!({"url":url,"interval":interval,"timeout":if mi{timeout}else{timeout/1000}});
        if let Some(lazy) = self.lazy {
            v["lazy"] = json!(lazy);
        }
        if let Some(s) = &self.strategy {
            v["strategy"] = json!(s);
        }
        if mi && test {
            v["tolerance"] = json!(tolerance);
        }
        Ok(v)
    }
}
pub fn capabilities(mi: bool) -> V {
    let mut types = json!({});
    for ty in TYPES {
        types[ty] = json!({"nested":mi||ty=="select","builtins":if ty!="select"{vec![]}else if mi{vec!["DIRECT","REJECT","PASS"]}else{vec!["DIRECT","REJECT","PROXY"]},"probe":ty!="select","tolerance":mi&&ty=="url-test"});
    }
    json!({"types":types,"maxDepth":8,"maxGroups":64,"timeoutUnit":if mi{"ms"}else{"s"},"intervalUnit":"s","deviceUnverified":!mi,
 "defaults":Probe::default().effective(&Probe::default(),mi,"url-test").ok()})
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn exact_units_and_inheritance() {
        let mut probe = Probe {
            timeout_ms: Some(1500),
            ..Default::default()
        };
        let empty = Probe::default();
        assert_eq!(
            empty.effective(&probe, false, "url-test").unwrap_err(),
            "whole-seconds"
        );
        assert_eq!(
            probe.effective(&empty, true, "fallback").unwrap()["timeout"],
            1500
        );
        assert!(probe.effective(&empty, true, "select").is_err());
        probe.timeout_ms = Some(5000);
        assert_eq!(
            probe.effective(&empty, false, "load-balance").unwrap()["timeout"],
            5
        );
        probe.tolerance_ms = Some(0);
        assert!(probe.effective(&empty, false, "url-test").is_err());
        assert!(empty.effective(&probe, false, "fallback").is_err());
        assert_eq!(
            probe.effective(&empty, true, "url-test").unwrap()["tolerance"],
            0
        );
        for url in [
            "http://example.org",
            "https://localhost",
            "https://a.local",
            "https://x@a.test",
            "https://192.0.2.1",
            "https://a.test/#x",
            "https://a.test/,x=1",
            "https://a.test/\n[Rule]",
        ] {
            assert!(!public_url(url));
        }
    }
}
