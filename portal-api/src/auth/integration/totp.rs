use crate::domain::*;
use ring::{
    aead::{AES_256_GCM, Aad, LessSafeKey, Nonce, UnboundKey},
    hmac,
};
use subtle::ConstantTimeEq;
fn key(root: &[u8]) -> Result<LessSafeKey> {
    let bytes = super::signature(root, "aead", "totp-seed");
    Ok(LessSafeKey::new(
        UnboundKey::new(&AES_256_GCM, &bytes).map_err(|_| Error::Unavailable)?,
    ))
}
pub(in crate::auth) fn seal(root: &[u8], id: Uuid, seed: &[u8]) -> Result<Vec<u8>> {
    let nonce = super::random::<12>()?;
    let mut enc = seed.to_vec();
    key(root)?
        .seal_in_place_append_tag(
            Nonce::assume_unique_for_key(nonce),
            Aad::from(id.as_bytes()),
            &mut enc,
        )
        .map_err(|_| Error::Unavailable)?;
    Ok([nonce.as_slice(), enc.as_slice()].concat())
}
pub(in crate::auth) fn open(root: &[u8], id: Uuid, cipher: &[u8]) -> Result<Vec<u8>> {
    let (nonce, body) = cipher.split_at_checked(12).ok_or(Error::Unavailable)?;
    let mut body = body.to_vec();
    let clear = key(root)?
        .open_in_place(
            Nonce::try_assume_unique_for_key(nonce).map_err(|_| Error::Unavailable)?,
            Aad::from(id.as_bytes()),
            &mut body,
        )
        .map_err(|_| Error::Unavailable)?;
    Ok(clear.to_vec())
}
fn totp(seed: &[u8], step: i64) -> String {
    let tag = hmac::sign(
        &hmac::Key::new(hmac::HMAC_SHA1_FOR_LEGACY_USE_ONLY, seed),
        &step.to_be_bytes(),
    );
    let bytes = tag.as_ref();
    let i = (bytes[19] & 15) as usize;
    let value = u32::from_be_bytes(bytes[i..i + 4].try_into().unwrap()) & 0x7fff_ffff;
    format!("{:06}", value % 1_000_000)
}
pub(in crate::auth) fn step(seed: &[u8], code: &str, last: i64, now: i64) -> Result<i64> {
    let current = now / 30;
    (current - 1..=current + 1)
        .find(|&n| n > last && bool::from(totp(seed, n).as_bytes().ct_eq(code.as_bytes())))
        .ok_or(Error::Expired)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn rfc6238_and_replay() {
        let seed = b"12345678901234567890";
        assert_eq!(step(seed, "287082", -1, 59), Ok(1));
        assert_eq!(step(seed, "287082", 1, 59), Err(Error::Expired));
        let key = super::super::random::<32>().unwrap();
        let id = Uuid::new_v4();
        let enc = seal(&key, id, seed).unwrap();
        assert!(open(&key, id, &enc).unwrap() == seed);
        assert!(open(&key, Uuid::new_v4(), &enc).is_err());
    }
}
