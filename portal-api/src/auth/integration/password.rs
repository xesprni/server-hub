use crate::domain::*;
use argon2::{
    Argon2, PasswordHasher, PasswordVerifier,
    password_hash::{PasswordHash, SaltString},
};
use std::sync::{Arc, LazyLock};
use tokio::sync::Semaphore;
static HASHES: LazyLock<Arc<Semaphore>> = LazyLock::new(|| Arc::new(Semaphore::new(4)));
async fn blocking<T: Send + 'static>(
    work: impl FnOnce() -> Result<T> + Send + 'static,
) -> Result<T> {
    let permit = HASHES
        .clone()
        .try_acquire_owned()
        .map_err(|_| Error::Rate)?;
    tokio::task::spawn_blocking(move || {
        let _permit = permit;
        work()
    })
    .await
    .map_err(|_| Error::Unavailable)?
}
pub(in crate::auth) async fn hash(password: String) -> Result<String> {
    blocking(move || {
        let salt =
            SaltString::encode_b64(&super::random::<16>()?).map_err(|_| Error::Unavailable)?;
        Argon2::default()
            .hash_password(password.as_bytes(), &salt)
            .map(|x| x.to_string())
            .map_err(|_| Error::Unavailable)
    })
    .await
}
pub(in crate::auth) async fn verify(password: String, phc: &str) -> Result<bool> {
    let phc = phc.to_owned();
    blocking(move || {
        let parsed = PasswordHash::new(&phc).map_err(|_| Error::Unavailable)?;
        Ok(Argon2::default()
            .verify_password(password.as_bytes(), &parsed)
            .is_ok())
    })
    .await
}
#[cfg(test)]
mod tests {
    use super::*;
    #[tokio::test]
    async fn unique_argon_salts() {
        let p = Uuid::new_v4().to_string();
        let a = hash(p.clone()).await.unwrap();
        assert!(a.starts_with("$argon2id$"));
        assert!(a != hash(p.clone()).await.unwrap());
        assert!(verify(p, &a).await.unwrap());
        assert!(!verify("wrong".into(), &a).await.unwrap());
    }
}
