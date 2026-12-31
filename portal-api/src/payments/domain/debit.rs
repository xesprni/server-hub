use super::{field, units};
use crate::domain::*;
use serde::Deserialize;
#[derive(Deserialize)]
struct Event {
    data: Data,
}
#[derive(Deserialize)]
struct Data {
    amount: Box<serde_json::value::RawValue>,
}
pub(super) fn normalize(raw: &[u8], ch: &V) -> Result<V> {
    let e: V = serde_json::from_slice(raw).map_err(|_| Error::Denied)?;
    let v = &e["data"];
    let amount = serde_json::from_slice::<Event>(raw)
        .map_err(|_| Error::Denied)?
        .data
        .amount;
    let minor = units(amount.get(), 2)?;
    let merchant = v["resource"]["profile_id"]
        .as_u64()
        .ok_or(Error::Denied)?
        .to_string();
    let balance = v["balance_id"].as_u64().ok_or(Error::Denied)?.to_string();
    let transfer = field(v, "transfer_reference")?;
    if ch["environment"] != "live"
        || ch["merchant"] != merchant
        || ch["settings"]["balance"] != balance
        || v["transaction_type"] != "debit"
        || v["currency"] != "USD"
        || v["channel_name"] != "TRANSFER"
        || !transfer.bytes().all(|b| b.is_ascii_digit())
        || transfer.len() > 20
        || minor == "0"
    {
        return Err(Error::Denied);
    }
    let at = chrono::DateTime::parse_from_rfc3339(field(v, "occurred_at")?)
        .map_err(|_| Error::Denied)?;
    Ok(
        json!({"merchant":merchant,"balance":balance,"currency":"USD","transfer":transfer,"minor":minor,"occurred_at":at}),
    )
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn bank_identity_and_minor_units() {
        let channel = json!({"environment":"live","merchant":"72","settings":{"balance":"18"}});
        let event=br#"{"data":{"resource":{"profile_id":72},"balance_id":18,"transaction_type":"debit","currency":"USD","amount":15.17,"channel_name":"TRANSFER","transfer_reference":"34","occurred_at":"2026-03-19T10:12:01Z"}}"#;
        assert_eq!(normalize(event, &channel).unwrap()["minor"], "1517");
        for (a, b) in [
            ("72", "99"),
            ("18", "28"),
            ("USD", "EUR"),
            ("debit", "credit"),
            ("15.17", "15.171"),
        ] {
            let altered = std::str::from_utf8(event).unwrap().replace(a, b);
            assert!(normalize(altered.as_bytes(), &channel).is_err());
        }
    }
}
