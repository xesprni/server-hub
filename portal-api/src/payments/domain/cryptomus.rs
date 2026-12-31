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
struct Fields;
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
            if key == "sign" {
                signature = map.next_value()?;
                continue;
            }
            let raw = map.next_value::<&RawValue>()?;
            let value = match raw.get().as_bytes().first() {
                Some(b'"') => serde_json::from_str::<String>(raw.get())
                    .map(|v| json!(v).to_string())
                    .map_err(serde::de::Error::custom)?,
                _ => raw.get().to_owned(),
            };
            args.push(format!("{}:{value}", json!(key)));
        }
        let body = format!("{{{}}}", args.join(",")).replace('/', "\\/");
        Ok(Payload { body, signature })
    }
}
impl<'de> Deserialize<'de> for Payload {
    fn deserialize<D: Deserializer<'de>>(d: D) -> std::result::Result<Self, D::Error> {
        d.deserialize_map(Fields)
    }
}
pub(super) fn authenticate(raw: &[u8], key: &str) -> Result<V> {
    let data: Payload = serde_json::from_slice(raw).map_err(|_| Error::Denied)?;
    let digest = super::verify::crypto_sign(data.body.as_bytes(), key);
    if !bool::from(digest.as_bytes().ct_eq(data.signature.as_bytes())) {
        return Err(Error::Denied);
    }
    serde_json::from_str(&data.body).map_err(|_| Error::Denied)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn order_and_escaping() {
        let key = Uuid::new_v4().to_string();
        let digest =
            super::super::verify::crypto_sign(r#"{"uuid":"x","memo":"a\/b"}"#.as_bytes(), &key);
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
}
