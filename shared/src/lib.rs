pub mod files;
#[cfg(feature = "routing")]
pub mod routing;
pub mod task;
#[cfg(feature = "payment-vault")]
pub mod vault;
use sha2::{Digest, Sha256};
pub const PROTOCOL: u32 = 1;
pub fn digest(s: &str) -> bool {
    s.len() == 64 && s.bytes().all(|b| b.is_ascii_hexdigit())
}
pub fn hash(b: impl AsRef<[u8]>) -> String {
    format!("{:x}", Sha256::digest(b))
}
pub fn now() -> i64 {
    std::time::UNIX_EPOCH
        .elapsed()
        .unwrap_or_default()
        .as_secs() as i64
}
pub fn id(s: &str) -> bool {
    (1..=80).contains(&s.len())
        && s.as_bytes()[0].is_ascii_alphanumeric()
        && s.bytes()
            .all(|c| c.is_ascii_alphanumeric() || b"._-".contains(&c))
}
/// Reserved for explicitly installed cloud and out-of-band integrations.
pub trait PowerProvider {
    fn status(&self, resource: &str) -> Result<String, String>;
}
