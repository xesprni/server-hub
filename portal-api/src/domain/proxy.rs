use ipnet::IpNet;
use std::net::IpAddr;

pub(crate) struct Proxy {
    trusted: Vec<IpNet>,
    pub(crate) header: String,
}
impl Proxy {
    pub(crate) fn parse(cidrs: &str, header: &str) -> anyhow::Result<Self> {
        let header = header.trim().to_ascii_lowercase();
        anyhow::ensure!(
            header.len() <= 64
                && header.len() > 2
                && header
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b == b'-')
                && (header.starts_with("x-")
                    || matches!(header.as_str(), "cf-connecting-ip" | "true-client-ip"))
                && header != "x-portal-csrf",
            "invalid CLIENT_IP_HEADER"
        );
        let trusted = if cidrs.trim().is_empty() {
            Vec::new()
        } else {
            cidrs
                .split(',')
                .map(|s| s.trim().parse::<IpNet>())
                .collect::<Result<Vec<_>, _>>()?
        };
        anyhow::ensure!(
            trusted.iter().all(|n| n.prefix_len() > 0),
            "unrestricted proxy range"
        );
        Ok(Self { trusted, header })
    }
    fn trusts(&self, ip: IpAddr) -> bool {
        self.trusted.iter().any(|net| net.contains(&ip))
    }
    pub(crate) fn client<'a>(
        &self,
        peer: IpAddr,
        headers: impl Iterator<Item = &'a [u8]>,
    ) -> IpAddr {
        let peer = peer.to_canonical();
        if !self.trusts(peer) {
            return peer;
        }
        // Reject the entire chain on malformed, ambiguous or oversized input.
        // Never accept a leftmost value on trust alone.
        let mut hops = Vec::new();
        for header in headers {
            let Ok(list) = std::str::from_utf8(header) else {
                return peer;
            };
            for hop in list.split(',') {
                if hops.len() >= 32 {
                    return peer;
                }
                let Ok(ip) = hop.trim_matches([' ', '\t']).parse::<IpAddr>() else {
                    return peer;
                };
                let ip = ip.to_canonical();
                if ip.is_unspecified() || ip.is_multicast() {
                    return peer;
                }
                hops.push(ip);
            }
        }
        hops.into_iter()
            .rev()
            .find(|ip| !self.trusts(*ip))
            .unwrap_or(peer)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn check(trust: &str, peer: &str, headers: &[&str], expected: &str) {
        let p = Proxy::parse(trust, "X-Client-IP").unwrap();
        let client = p.client(peer.parse().unwrap(), headers.iter().map(|v| v.as_bytes()));
        assert_eq!(client.to_string(), expected)
    }
    #[test]
    fn direct_and_forged() {
        check("", "192.0.2.3", &["203.0.113.4"], "192.0.2.3");
        check(
            "192.0.2.0/24",
            "198.51.100.1",
            &["203.0.113.4,192.0.2.7"],
            "198.51.100.1",
        );
    }
    #[test]
    fn strip_only_trusted_suffix() {
        check(
            "192.0.2.0/24,2001:db8:2::/48",
            "::ffff:192.0.2.1",
            &["198.51.100.9, 2001:db8:1::a", "2001:db8:2::8, 192.0.2.7"],
            "2001:db8:1::a",
        );
        check(
            "2001:db8::/32",
            "2001:db8::8",
            &["::ffff:198.51.100.1"],
            "198.51.100.1",
        )
    }
    #[test]
    fn malformed_or_missing_fails_closed() {
        for list in [
            vec![],
            vec!["192.0.2.4"],
            vec!["bad,203.0.113.2"],
            vec!["::"],
            vec!["198.51.100.5,"],
            vec!["::1"; 33],
        ] {
            check("192.0.2.0/24", "192.0.2.1", &list, "192.0.2.1")
        }
        for (cidrs, name) in [
            ("0.0.0.0/0", "X-Test"),
            ("bad", "X-Test"),
            ("", "cookie"),
            ("", "X-Portal-CSRF"),
            ("", "X-Bad\nField"),
        ] {
            assert!(Proxy::parse(cidrs, name).is_err())
        }
    }
}
