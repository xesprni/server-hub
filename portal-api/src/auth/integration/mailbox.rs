use crate::{config::Settings, domain::*};
// This sink is absent from both the default binary and optimized builds.
// No code retrieval route, test credential, third-party request or logging.
pub(in crate::auth) async fn deliver(
    settings: &Settings,
    sender: String,
    email: String,
    purpose: &str,
    code: String,
) -> Result<()> {
    #[cfg(all(feature = "local-mailbox", debug_assertions, unix))]
    {
        use std::io::Write;
        use std::os::unix::fs::OpenOptionsExt;
        let dir = settings.mailbox.clone().ok_or(Error::Unavailable)?;
        let payload =
            json!({"sender":sender,"email":email,"purpose":purpose,"code":code}).to_string();
        tokio::task::spawn_blocking(move || -> std::io::Result<()> {
            let path = dir.join(Uuid::new_v4().to_string());
            let mut file = std::fs::OpenOptions::new()
                .write(true)
                .create_new(true)
                .mode(0o600)
                .open(&path)?;
            file.write_all(payload.as_bytes())?;
            std::fs::rename(&path, path.with_extension("json"))
        })
        .await
        .map_err(|_| Error::Unavailable)?
        .map_err(|_| Error::Unavailable)
    }
    #[cfg(not(all(feature = "local-mailbox", debug_assertions, unix)))]
    {
        let _ = (&settings.mailbox, sender, email, purpose, code);
        Err(Error::Unavailable)
    }
}
