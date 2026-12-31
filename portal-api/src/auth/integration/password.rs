use crate::domain::*;
use argon2::{
    Algorithm, Argon2, Params, PasswordHasher, PasswordVerifier, Version,
    password_hash::{PasswordHash, SaltString},
};
use std::sync::{Arc, LazyLock};
use std::time::Duration;
use tokio::sync::Semaphore;
use tokio::time::timeout;

static HASHES: LazyLock<Arc<Semaphore>> = LazyLock::new(|| {
    let lanes = std::env::var("PASSWORD_WORKERS")
        .ok()
        .and_then(|v| v.parse().ok())
        .filter(|n| (1..=16).contains(n))
        .unwrap_or(4);
    Arc::new(Semaphore::new(lanes))
});
static QUEUE: Semaphore = Semaphore::const_new(32);

fn engine() -> Argon2<'static> {
    let params = Params::new(19456, 2, 1, None).expect("fixed Argon2id parameters");
    Argon2::new(Algorithm::Argon2id, Version::V0x13, params)
}

async fn blocking<T: Send + 'static>(
    work: impl FnOnce() -> Result<T> + Send + 'static,
) -> Result<T> {
    // Cap waiting requests separately from CPU/memory permits. Cancellation
    // of an HTTP request must not release the permit of a running hash.
    let place = QUEUE.try_acquire().map_err(|_| Error::Rate)?;
    let permit = timeout(Duration::from_secs(8), HASHES.clone().acquire_owned())
        .await
        .map_err(|_| Error::Rate)?
        .map_err(|_| Error::Unavailable)?;
    drop(place);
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
        engine()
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
        Ok(engine()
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
