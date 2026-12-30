//! Durable local identity, crash markers and receipt outbox.
use anyhow::Result;
use serde_json::Value;
use std::{fs, path::Path};
pub(crate) fn atomic(path: &Path, bytes: &[u8], mode: u32) -> Result<()> {
    use std::io::Write;
    use std::os::unix::fs::OpenOptionsExt;
    let tmp = path.with_file_name(format!(".{}", uuid::Uuid::new_v4()));
    let mut f = fs::OpenOptions::new()
        .create_new(true)
        .write(true)
        .mode(mode)
        .open(&tmp)?;
    f.write_all(bytes)?;
    f.sync_all()?;
    fs::rename(tmp, path)?;
    if let Some(parent) = path.parent() {
        fs::File::open(parent)?.sync_all()?;
    }
    Ok(())
}

pub fn read(root: &Path, file: &str) -> Result<Option<Value>> {
    match fs::read(root.join(file)) {
        Ok(bytes) => Ok(Some(serde_json::from_slice(&bytes)?)),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e.into()),
    }
}
pub fn save(root: &Path, file: &str, value: &Value) -> Result<()> {
    atomic(&root.join(file), &serde_json::to_vec(value)?, 0o600)
}
pub fn acknowledged(root: &Path, file: &str) -> Result<()> {
    fs::remove_file(root.join(file))?;
    fs::File::open(root)?.sync_all()?;
    Ok(())
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn corrupt_marker_fails_closed() {
        let dir = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        fs::create_dir(&dir).unwrap();
        assert!(read(&dir, "last").unwrap().is_none());
        atomic(&dir.join("last"), b"{", 0o600).unwrap();
        assert!(read(&dir, "last").is_err());
        fs::remove_file(dir.join("last")).unwrap();
        fs::remove_dir(dir).unwrap();
    }
}
