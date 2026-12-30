//! Only the local operator selects artifact files or download URLs.
//! The task supplies an approved digest and configuration revision.
use super::*;
use sha2::{Digest, Sha256};
use std::io::Write;
const LIMIT: u64 = 256 * 1024 * 1024;
pub fn verify(path: &Path, digest: &str) -> Result<()> {
    let mut file = fs::File::open(path)?;
    ensure!(
        file.metadata()?.is_file() && file.metadata()?.len() <= LIMIT,
        "invalid artifact"
    );
    let mut ctx = Sha256::new();
    let n = std::io::copy(&mut std::io::Read::take(&mut file, LIMIT + 1), &mut ctx)?;
    ensure!(
        n <= LIMIT && format!("{:x}", ctx.finalize()) == digest,
        "artifact digest mismatch"
    );
    Ok(())
}
pub async fn prepare(agent: &Agent, artifact: &V, digest: &str) -> Result<()> {
    let Some(file) = artifact["file"].as_str() else {
        return Ok(());
    };
    let path = Path::new(file);
    ensure!(path.is_absolute(), "invalid local file");
    if !path.exists()
        && let Some(url) = artifact["url"].as_str()
    {
        endpoint(url)?;
        let tmp = path.with_file_name(uuid::Uuid::new_v4().to_string());
        let result = async {
            let mut response = agent
                .client
                .get(url)
                .send()
                .await
                .context("asset unavailable")?;
            ensure!(
                response.status().is_success() && response.content_length().unwrap_or(0) <= LIMIT,
                "asset unavailable or too large"
            );
            let mut out = fs::OpenOptions::new()
                .write(true)
                .create_new(true)
                .open(&tmp)?;
            let mut bytes = 0;
            while let Some(chunk) = response.chunk().await.context("asset stream interrupted")? {
                bytes += chunk.len() as u64;
                ensure!(bytes <= LIMIT, "asset too large");
                out.write_all(&chunk)?;
            }
            out.sync_all()?;
            verify(&tmp, digest)?;
            fs::hard_link(&tmp, path)?;
            Ok::<_, anyhow::Error>(())
        }
        .await;
        let _ = fs::remove_file(tmp);
        result?;
    }
    verify(path, digest)
}
pub fn binding(s: &V) -> Result<String> {
    let mut inputs = vec![shared::hash(s.to_string())];
    if let Some(driver) = s["driver"].as_str() {
        let path = Path::new(driver);
        ensure!(path.is_absolute(), "local driver path");
        let parent = path.parent().context("driver parent")?;
        for file in [
            path.to_owned(),
            parent.join("service.conf"),
            parent.join("compose.yaml"),
        ] {
            if file.exists() {
                ensure!(
                    file.metadata()?.len() < 1024 * 1024,
                    "binding file too large"
                );
                inputs.push(shared::hash(fs::read(file)?));
            }
        }
    }
    if let Some(files) = s["bindingFiles"].as_array() {
        for file in files {
            let p = Path::new(file.as_str().context("bad binding path")?);
            ensure!(
                p.is_absolute() && p.metadata()?.len() < 1024 * 1024,
                "invalid binding file"
            );
            inputs.push(shared::hash(fs::read(p)?));
        }
    }
    Ok(shared::hash(inputs.join("/")))
}
