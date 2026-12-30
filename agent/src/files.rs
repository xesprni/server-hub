use super::*;
use base64::{Engine, engine::general_purpose::STANDARD};
use std::{
    io::Read,
    os::unix::fs::{MetadataExt, OpenOptionsExt},
};
const LIMIT: usize = 256 * 1024;
fn read(path: &Path) -> Result<Vec<u8>> {
    let f = fs::OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
        .open(path)?;
    let m = f.metadata()?;
    ensure!(m.is_file() && m.nlink() == 1, "not a regular private file");
    let mut data = vec![];
    f.take(LIMIT as u64 + 1).read_to_end(&mut data)?;
    ensure!(data.len() <= LIMIT, "file too large");
    Ok(data)
}
pub fn handle(s: &V, t: &Task) -> Result<V> {
    let root = PathBuf::from(field(s, "files")?);
    ensure!(root.canonicalize()? == root && root.is_dir(), "unsafe root");
    let names = s["allowed"].as_array().context("file allowlist required")?;
    if t.op == "list" {
        return Ok(json!(
            names
                .iter()
                .filter(|n| n.as_str().is_some_and(|p| id(p)
                    && root
                        .join(p)
                        .symlink_metadata()
                        .is_ok_and(|m| m.is_file() && m.nlink() == 1)))
                .collect::<Vec<_>>()
        ));
    }
    let name = field(&t.args, "path")?;
    ensure!(id(name) && names.contains(&json!(name)), "path denied");
    let path = root.join(name);
    let data = if path.try_exists()? {
        Some(read(&path)?)
    } else {
        ensure!(path.symlink_metadata().is_err(), "link denied");
        None
    };
    let version = data.as_ref().map(shared::hash).unwrap_or_default();
    if t.op == "read" {
        return Ok(
            json!({"version":version,"body":STANDARD.encode(data.context("missing file")?)}),
        );
    }
    ensure!(field(&t.args, "version")? == version, "edit conflict");
    let bytes = STANDARD.decode(field(&t.args, "body")?)?;
    ensure!(bytes.len() <= LIMIT, "file too large");
    atomic(&path, &bytes, 0o600)?;
    Ok(json!({"version":shared::hash(bytes)}))
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn files() {
        let root = env::temp_dir()
            .canonicalize()
            .unwrap()
            .join(uuid::Uuid::new_v4().to_string());
        fs::create_dir(&root).unwrap();
        let s = json!({"files":root,"allowed":["a","b"]});
        let mut t = Task {
            id: 1,
            protocol: 1,
            deadline: 0,
            service: "web".into(),
            op: "write".into(),
            adopted: true,
            args: json!({"version":"","body":"aGk=","path":"a"}),
        };
        assert!(handle(&s, &t).is_ok());
        assert!(handle(&s, &t).is_err());
        std::os::unix::fs::symlink(root.join("a"), root.join("b")).unwrap();
        for path in ["b", "../a", ".", "c"] {
            t.args["path"] = json!(path);
            assert!(handle(&s, &t).is_err())
        }
        fs::remove_dir_all(root).unwrap();
    }
}
