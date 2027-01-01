//! Serialize the unsigned fields in gateway order. The provider signs compact
//! JSON, with escaped slashes and unescaped Unicode. Reject duplicate keys.
use crate::domain::*;
use serde::{
    Deserialize, Deserializer,
    de::{MapAccess, Visitor},
};
use serde_json::value::RawValue;
use std::collections::BTreeSet;
use subtle::ConstantTimeEq;
struct Payload {
    body: String,
    signature: String,
}
struct Fields(u8);

// Decode strings before escaping slashes once, after the entire object is
// assembled. Preserve object insertion order (including nested conversions).
fn compact(raw: &RawValue, depth: u8) -> serde_json::Result<String> {
    if depth > 32 {
        return Err(serde::de::Error::custom("nesting limit"));
    }
    match raw.get().as_bytes()[0] {
        b'{' => Ok(serde_json::Deserializer::from_str(raw.get())
            .deserialize_map(Fields(depth))?
            .body),
        b'[' => {
            let values: Vec<&RawValue> = serde_json::from_str(raw.get())?;
            let parts = values
                .into_iter()
                .map(|v| compact(v, depth + 1))
                .collect::<serde_json::Result<Vec<_>>>()?;
            Ok(format!("[{}]", parts.join(",")))
        }
        b'"' => serde_json::to_string(&serde_json::from_str::<String>(raw.get())?),
        _ => Ok(raw.get().to_string()),
    }
}
impl<'de> Visitor<'de> for Fields {
    type Value = Payload;
    fn expecting(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("a signed invoice event")
    }
    fn visit_map<M: MapAccess<'de>>(self, mut map: M) -> std::result::Result<Payload, M::Error> {
        let mut seen = BTreeSet::new();
        let mut args = Vec::new();
        let mut signature = String::new();
        while let Some(key) = map.next_key::<String>()? {
            if !seen.insert(key.clone()) {
                return Err(serde::de::Error::custom("duplicate field"));
            }
            if self.0 == 0 && key == "sign" {
                signature = map.next_value()?;
                continue;
            }
            let raw = map.next_value::<&RawValue>()?;
            let value = compact(raw, self.0 + 1).map_err(serde::de::Error::custom)?;
            args.push(format!("{}:{value}", json!(key)));
        }
        let body = format!("{{{}}}", args.join(","));
        Ok(Payload { body, signature })
    }
}
impl<'de> Deserialize<'de> for Payload {
    fn deserialize<D: Deserializer<'de>>(d: D) -> std::result::Result<Self, D::Error> {
        d.deserialize_map(Fields(0))
    }
}
pub(super) fn authenticate(raw: &[u8], key: &str) -> Result<(V, String)> {
    let data: Payload = serde_json::from_slice(raw).map_err(|_| Error::Denied)?;
    let body = data
        .body
        .replace('/', "\\/")
        .replace('\u{2028}', "\\u2028")
        .replace('\u{2029}', "\\u2029");
    let digest = super::verify::crypto_sign(body.as_bytes(), key);
    if !bool::from(digest.as_bytes().ct_eq(data.signature.as_bytes())) {
        return Err(Error::Denied);
    }
    Ok((
        serde_json::from_str(&body).map_err(|_| Error::Denied)?,
        shared::hash(body.as_bytes()),
    ))
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn order_and_escaping() {
        let key = Uuid::new_v4().to_string();
        let digest = crate::payments::domain::verify::crypto_sign(
            r#"{"uuid":"x","memo":"a\/b"}"#.as_bytes(),
            &key,
        );
        let raw = format!(r#"{{"uuid": "x","sign":"{digest}", "memo":"a/b"}}"#);
        assert!(authenticate(raw.as_bytes(), &key).is_ok());
        assert!(authenticate(raw.replace("a/b", "a/c").as_bytes(), &key).is_err());
        assert!(
            authenticate(
                raw.replace("\"memo\"", "\"uuid\":\"x\",\"memo\"")
                    .as_bytes(),
                &key
            )
            .is_err()
        );
    }

    #[test]
    fn nested_replays_share_the_signed_fingerprint() {
        let key = Uuid::new_v4().to_string();
        let body = r#"{"uuid":"x","convert":{"to":"a\/b","data":["支付\/USD",{"sign":true}]}}"#;
        let sig = crate::payments::domain::verify::crypto_sign(body.as_bytes(), &key);
        let raw = format!(
            r#"{{"sign":"{sig}", "uuid":"x","convert": {{ "to":"a/b", "data":["支付\/USD", {{"sign":true}}]}}}}"#
        );
        for enc in [
            &raw,
            &raw.replace("a/b", r"a\/b").replace("支付", r"\u652f\u4ed8"),
        ] {
            let (id, target, _) = crate::payments::domain::verify::verify(
                enc.as_bytes(),
                &json!({"kind":"crypto"}),
                &key,
                "",
                "",
            )
            .unwrap();
            assert_eq!(id, shared::hash(body.as_bytes()));
            assert_eq!(target, "x");
        }
        for bad in [
            raw.replace("a/b", "c"),
            raw.replace("true", "false"),
            raw.replace("\"to\"", "\"to\":1,\"to\""),
            raw.replace(&sig, "bad"),
        ] {
            assert!(authenticate(bad.as_bytes(), &key).is_err());
        }
    }
}
