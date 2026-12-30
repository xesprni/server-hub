//! Only the local operator selects artifact files or download URLs.
//! The task supplies an approved digest and configuration revision.
use super::*;
use sha2::{Digest, Sha256};
use tokio::io::AsyncWriteExt;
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
pub async fn verified(path: &Path, digest: &str) -> Result<()> {
    let path = path.to_owned();
    let digest = digest.to_owned();
    tokio::task::spawn_blocking(move || verify(&path, &digest)).await?
}
pub async fn prepare(agent: &Agent, artifact: &V, digest: &str) -> Result<()> {
    let Some(file) = artifact["file"].as_str() else {
        return Ok(());
    };
    let path = Path::new(file);
    ensure!(path.is_absolute(), "invalid local file");
    if !tokio::fs::try_exists(path).await?
        && let Some(url) = artifact["url"].as_str()
    {
        endpoint(url)?;
        let tmp = path.with_file_name(uuid::Uuid::new_v4().to_string());
        let result = async {
            let client = Client::builder()
                .connect_timeout(Duration::from_secs(10))
                .read_timeout(Duration::from_secs(30))
                .timeout(seconds(&agent.config, "downloadTimeout", 300))
                .redirect(reqwest::redirect::Policy::none())
                .build()?;
            let mut response =
                release_asset::download(&client, &agent.state, artifact, url).await?;
            ensure!(
                response.status().is_success() && response.content_length().unwrap_or(0) <= LIMIT,
                "asset unavailable or too large"
            );
            let mut out = tokio::fs::OpenOptions::new()
                .mode(0o600)
                .write(true)
                .create_new(true)
                .open(&tmp)
                .await?;
            let mut bytes = 0;
            while let Some(chunk) = response.chunk().await.context("asset stream interrupted")? {
                bytes += chunk.len() as u64;
                ensure!(bytes <= LIMIT, "asset too large");
                out.write_all(&chunk).await?;
            }
            out.sync_all().await?;
            drop(out);
            verified(&tmp, digest).await?;
            tokio::fs::hard_link(&tmp, path).await?;
            Ok::<_, anyhow::Error>(())
        }
        .await;
        let _ = fs::remove_file(tmp);
        result?;
    }
    verified(path, digest).await
}
pub async fn binding(s: &V) -> Result<String> {
    let service = s.clone();
    tokio::task::spawn_blocking(move || local_binding(&service)).await?
}
fn local_binding(s: &V) -> Result<String> {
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
                    file.is_file() && file.metadata()?.len() < 1024 * 1024,
                    "binding file too large"
                );
                inputs.push(shared::hash(fs::read(file)?));
            }
        }
    }
    if s["runtime"] == "quadlet" {
        let file = Path::new(field(s, "quadletFile")?);
        if file.is_absolute()
            && file.canonicalize().is_ok_and(|v| v == file)
            && file
                .metadata()
                .is_ok_and(|m| m.is_file() && m.len() < 1024 * 1024)
        {
            inputs.push(shared::hash(fs::read(file)?));
        } else {
            inputs.push("invalid-quadlet".into())
        }
    }
    if let Some(files) = s["bindingFiles"].as_array() {
        for file in files {
            let p = Path::new(file.as_str().context("bad binding path")?);
            ensure!(
                p.is_absolute() && p.is_file() && p.metadata()?.len() < 1024 * 1024,
                "invalid binding file"
            );
            inputs.push(shared::hash(fs::read(p)?));
        }
    }
    Ok(shared::hash(inputs.join("/")))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[tokio::test]
    async fn slow_local_download_is_separate_from_control_timeout() {
        use tokio::io::AsyncReadExt;
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}/file", listener.local_addr().unwrap());
        let path = env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        fs::create_dir(&path).unwrap();
        let dest = path.join("artifact");
        let bytes = vec![18u8; 8 * 1024 * 1024];
        let digest = shared::hash(&bytes);
        let sender = tokio::spawn(async move {
            let (mut stream, _) = listener.accept().await.unwrap();
            let mut buffer = [0; 2048];
            stream.readable().await.unwrap();
            let n = stream.read(&mut buffer).await.unwrap();
            assert!(n > 0);
            stream
                .write_all(
                    format!("HTTP/1.1 200 OK\r\nContent-Length: {}\r\n\r\n", bytes.len())
                        .as_bytes(),
                )
                .await
                .unwrap();
            for chunk in bytes.chunks(1024 * 1024) {
                sleep(Duration::from_millis(1350)).await;
                stream.write_all(chunk).await.unwrap()
            }
        });
        let agent = Agent {
            state: path,
            config: json!({}),
            identity: V::Null,
            caps: vec![],
            client: Client::builder()
                .timeout(Duration::from_secs(10))
                .build()
                .unwrap(),
            enabled: Default::default(),
            transport: Default::default(),
        };
        prepare(&agent, &json!({"url":url,"file":dest}), &digest)
            .await
            .unwrap();
        sender.await.unwrap();
        assert_eq!(fs::metadata(dest).unwrap().len(), 8388608);
    }
}
