use super::*;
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
