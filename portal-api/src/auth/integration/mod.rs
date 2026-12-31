mod mailbox;
mod password;
mod totp;
use crate::domain::*;
pub(in crate::auth) use mailbox::deliver;
pub(in crate::auth) use password::{hash, verify};
use ring::{
    hmac,
    rand::{SecureRandom, SystemRandom},
};
pub(in crate::auth) use totp::{open, seal, step};
pub(crate) fn random<const N: usize>() -> Result<[u8; N]> {
    let mut v = [0u8; N];
    SystemRandom::new()
        .fill(&mut v)
        .map_err(|_| Error::Unavailable)?;
    Ok(v)
}
pub(crate) fn signature(key: &[u8], scope: &str, value: &str) -> Vec<u8> {
    let k = hmac::Key::new(hmac::HMAC_SHA256, key);
    hmac::sign(&k, format!("{scope}\0{value}").as_bytes())
        .as_ref()
        .to_vec()
}
pub(crate) fn digest(key: &[u8], value: &str) -> Vec<u8> {
    signature(key, "session", value)
}
