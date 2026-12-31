use crate::domain::{Error, Result, V};
mod cryptomus;
mod debit;
pub(super) mod verify;
pub(super) fn field<'a>(v: &'a V, k: &str) -> Result<&'a str> {
    v[k].as_str()
        .filter(|s| !s.is_empty())
        .ok_or(Error::Invalid)
}
pub(super) fn units(raw: &str, scale: u32) -> Result<String> {
    let (whole, frac) = raw.split_once('.').unwrap_or((raw, ""));
    let size = scale as usize;
    if whole.is_empty()
        || whole.len() > 20
        || scale > 18
        || !whole
            .bytes()
            .chain(frac.bytes())
            .all(|b| b.is_ascii_digit())
        || !frac.get(size..).unwrap_or("").trim_matches('0').is_empty()
    {
        return Err(Error::Invalid);
    }
    let n = format!("{whole}{:0<size$}", &frac[..frac.len().min(size)]);
    Ok(n.parse::<u128>().map_err(|_| Error::Invalid)?.to_string())
}
pub(super) fn money(minor: &str) -> Result<String> {
    let n = minor.parse::<u64>().map_err(|_| Error::Invalid)?;
    Ok(format!("{}.{:02}", n / 100, n % 100))
}
pub(super) fn scale(asset: &str, network: &str) -> Result<u32> {
    match (asset, network) {
        ("USDT", "TRC20" | "ERC20" | "Polygon" | "Arbitrum")
        | ("USDC", "ERC20" | "Polygon" | "Arbitrum") => Ok(6),
        ("BTC", "Bitcoin") => Ok(8),
        ("ETH", "Ethereum") => Ok(18),
        _ => Err(Error::Invalid),
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn decimal_quotes_are_exact() {
        assert_eq!(units("0.000000000000000001", 18).unwrap(), "1");
        assert_eq!(units("999999999.9900", 2).unwrap(), "99999999999");
        assert_eq!(money("1").unwrap(), "0.01");
        for n in ["1.999", "-0.1", "2e8", "NaN", "1x"] {
            assert!(units(n, 2).is_err());
        }
        assert!(scale("BTC", "ERC20").is_err());
    }
}
