//! Versioned AEAD envelopes. The public storefront has neither key ring.
use data_encoding::{BASE64, HEXLOWER};
use ring::{
    aead::{self, Aad, LessSafeKey, Nonce, UnboundKey},
    rand::{SecureRandom, SystemRandom},
};
use serde_json::Value;
use std::collections::BTreeMap;
pub struct Keys(BTreeMap<String, [u8; 32]>);
impl Keys {
    pub fn load(name: &str) -> Option<Self> {
        let raw = std::env::var(name).ok()?;
        let items: BTreeMap<String, String> = serde_json::from_str(&raw).ok()?;
        let mut keys = BTreeMap::new();
        for (id, value) in items {
            if !super::id(&id) {
                return None;
            }
            let k = HEXLOWER.decode(value.as_bytes()).ok()?.try_into().ok()?;
            keys.insert(id, k);
        }
        (!keys.is_empty()).then_some(Self(keys))
    }
    fn key(&self, id: &str) -> Option<LessSafeKey> {
        Some(LessSafeKey::new(
            UnboundKey::new(&aead::AES_256_GCM, self.0.get(id)?).ok()?,
        ))
    }
    fn aad(id: &str, ch: &Value, purpose: &str) -> Vec<u8> {
        serde_json::json!([id, ch["kind"], ch["environment"], ch["merchant"], purpose])
            .to_string()
            .into_bytes()
    }
    pub fn seal(&self, id: &str, ch: &Value, purpose: &str, value: &str) -> Option<String> {
        let mut nonce = [0; 12];
        SystemRandom::new().fill(&mut nonce).ok()?;
        let mut data = value.as_bytes().to_vec();
        self.key(id)?
            .seal_in_place_append_tag(
                Nonce::assume_unique_for_key(nonce),
                Aad::from(Self::aad(id, ch, purpose)),
                &mut data,
            )
            .ok()?;
        Some(BASE64.encode(&[&nonce[..], &data].concat()))
    }
    pub fn open(&self, ch: &Value, purpose: &str, envelope: &str) -> Option<String> {
        let id = ch["key_id"].as_str()?;
        let mut data = BASE64.decode(envelope.as_bytes()).ok()?;
        let (iv, body) = data.split_at_mut_checked(12)?;
        let clear = self
            .key(id)?
            .open_in_place(
                Nonce::try_assume_unique_for_key(iv).ok()?,
                Aad::from(Self::aad(id, ch, purpose)),
                body,
            )
            .ok()?;
        String::from_utf8(clear.to_vec()).ok()
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn binds_identity_environment_and_purpose() {
        let mut key = [0; 32];
        SystemRandom::new().fill(&mut key).unwrap();
        let v = Keys(BTreeMap::from([("a".into(), key)]));
        let mut ch = serde_json::json!({"key_id":"a","kind":"stripe","merchant":"test","environment":"sandbox"});
        let blob = v.seal("a", &ch, "api", "sample").unwrap();
        assert_ne!(blob, v.seal("a", &ch, "api", "sample").unwrap());
        assert_eq!(v.open(&ch, "api", &blob).unwrap(), "sample");
        assert!(v.open(&ch, "hook", &blob).is_none());
        assert!(v.open(&ch, "api", &blob[..8]).is_none());
        ch["environment"] = "live".into();
        assert!(v.open(&ch, "api", &blob).is_none());
    }
}
