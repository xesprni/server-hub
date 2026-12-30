//! Traverse from an open directory descriptor. Never follow a link, including
//! during the final version check or rename. The file root is locally owned.
use super::*;
use base64::{Engine, engine::general_purpose::STANDARD};
use rustix::fs::{AtFlags, Mode, OFlags, open, openat, renameat, unlinkat};
use rustix::io::Errno;
use sha2::{Digest, Sha256};
use shared::{MAX_FILE, PART, hash, relative_file};
use std::{
    fs::File,
    io::{Read, Seek, SeekFrom, Write},
    os::unix::fs::MetadataExt,
};
const SMALL: u64 = 256 * 1024;
pub(super) fn target(s: &V, path: &str) -> Result<(File, String)> {
    ensure!(
        relative_file(path)
            && s["allowed"]
                .as_array()
                .context("allowlist")?
                .contains(&json!(path)),
        "path denied"
    );
    let root = Path::new(field(s, "files")?);
    ensure!(
        root.is_absolute() && root.canonicalize()? == root,
        "unsafe file root"
    );
    let flags = OFlags::NOFOLLOW | OFlags::DIRECTORY | OFlags::RDONLY | OFlags::CLOEXEC;
    let mut dir = open("/", flags, Mode::empty())?;
    for name in root.iter().skip(1) {
        dir = openat(&dir, name, flags, Mode::empty())?;
    }
    let mut components = path.split('/');
    let file = components.next_back().context("name")?;
    for p in components {
        dir = openat(&dir, p, flags, Mode::empty())?;
    }
    Ok((dir.into(), file.to_string()))
}
fn inspect(dir: &File, name: &str) -> Result<Option<File>> {
    let fd = match openat(
        dir,
        name,
        OFlags::RDONLY | OFlags::NONBLOCK | OFlags::NOFOLLOW | OFlags::CLOEXEC,
        Mode::empty(),
    ) {
        Ok(f) => f,
        Err(Errno::NOENT) => return Ok(None),
        Err(_) => anyhow::bail!("unsafe or unreadable file"),
    };
    let f = File::from(fd);
    let m = f.metadata()?;
    ensure!(
        m.is_file() && m.nlink() == 1 && m.len() <= MAX_FILE as u64,
        "unsafe or oversized file"
    );
    Ok(Some(f))
}
fn checksum(f: &mut File) -> Result<String> {
    f.rewind()?;
    let mut ctx = Sha256::new();
    let size = std::io::copy(&mut f.take(MAX_FILE as u64 + 1), &mut ctx)?;
    ensure!(size <= MAX_FILE as u64, "file too large");
    Ok(format!("{:x}", ctx.finalize()))
}
pub(super) fn version(dir: &File, name: &str) -> Result<String> {
    match inspect(dir, name)? {
        Some(mut f) => checksum(&mut f),
        None => Ok(String::new()),
    }
}
pub(super) fn publish(
    dir: &File,
    name: &str,
    old: &str,
    expected: &str,
    write: impl FnOnce(&mut File) -> Result<()>,
) -> Result<V> {
    let temp = format!(".hub-{}", uuid::Uuid::new_v4());
    let mut f = File::from(openat(
        dir,
        &temp,
        OFlags::CLOEXEC | OFlags::RDWR | OFlags::CREATE | OFlags::EXCL | OFlags::NOFOLLOW,
        Mode::from_raw_mode(0o600),
    )?);
    let result = (|| {
        write(&mut f)?;
        ensure!(checksum(&mut f)? == expected, "file checksum mismatch");
        if let Some(mut prior) = inspect(dir, name)? {
            let meta = prior.metadata()?;
            ensure!(checksum(&mut prior)? == old, "edit conflict");
            let target = f.metadata()?;
            if meta.uid() != target.uid() || meta.gid() != target.gid() {
                std::os::unix::fs::fchown(&f, Some(meta.uid()), Some(meta.gid()))?;
            }
            f.set_permissions(fs::Permissions::from_mode(meta.mode() & 0o777))?;
        } else {
            ensure!(old.is_empty(), "edit conflict")
        }
        f.sync_all()?;
        ensure!(version(dir, name)? == old, "edit conflict");
        renameat(dir, &temp, dir, name)?;
        dir.sync_all()?;
        Ok(json!({"version":expected}))
    })();
    if result.is_err() {
        let _ = unlinkat(dir, &temp, AtFlags::empty());
    }
    result
}
pub fn handle(s: &V, t: &Task) -> Result<V> {
    if t.op == "verify_write" {
        let (dir, name) = target(s, field(&t.args, "path")?)?;
        let actual = version(&dir, &name)?;
        let observed = if t.args["after"] == actual {
            "after"
        } else if t.args["before"] == actual {
            "before"
        } else {
            anyhow::bail!("different file version")
        };
        return Ok(
            json!({"prior":t.args["prior"],"challenge":t.args["challenge"],"observed":observed}),
        );
    }
    if t.op == "list" {
        let paths = s["allowed"].as_array().context("missing allowlist")?;
        let prefix = t.args["path"]
            .as_str()
            .map(|s| format!("{s}/"))
            .unwrap_or_default();
        return Ok(json!(
            paths
                .iter()
                .filter_map(V::as_str)
                .filter(|p| p.starts_with(&prefix))
                .filter(|p| target(s, p)
                    .and_then(|(dir, name)| inspect(&dir, &name))
                    .is_ok_and(|v| v.is_some()))
                .take(512)
                .collect::<Vec<_>>()
        ));
    }
    let (dir, name) = target(s, field(&t.args, "path")?)?;
    if t.op == "write" {
        let body = field(&t.args, "body")?;
        ensure!(
            body.len() <= SMALL.div_ceil(3) as usize * 4,
            "use a transfer"
        );
        let data = STANDARD.decode(body)?;
        ensure!(data.len() as u64 <= SMALL, "use a transfer");
        return publish(&dir, &name, field(&t.args, "version")?, &hash(&data), |f| {
            Ok(f.write_all(&data)?)
        });
    }
    let mut f = inspect(&dir, &name)?.context("missing file")?;
    let size = f.metadata()?.len();
    if t.op == "file_meta" {
        ensure!(
            size <= t.args["max_bytes"].as_u64().unwrap_or(MAX_FILE as u64),
            "file exceeds configured size limit"
        );
    }
    let version = checksum(&mut f)?;
    if t.op == "file_meta" {
        return Ok(json!({"size":size,"version":version}));
    }
    let (offset, limit) = if t.op == "file_chunk" {
        ensure!(
            t.args["version"] == version && t.args["size"] == size,
            "source changed"
        );
        let offset = t.args["part"]
            .as_u64()
            .and_then(|p| p.checked_mul(PART as u64))
            .context("part")?;
        ensure!(offset < size, "invalid offset");
        (offset, (size - offset).min(PART as u64))
    } else {
        ensure!(size <= SMALL, "use a transfer");
        (0, size)
    };
    f.seek(SeekFrom::Start(offset))?;
    let mut data = vec![0; limit as usize];
    f.read_exact(&mut data)?;
    Ok(json!({"body":STANDARD.encode(&data),"version":version,"sha256":hash(&data),"size":size}))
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
        fs::set_permissions(root.join("a"), fs::Permissions::from_mode(0o640)).unwrap();
        t.args["version"] = json!(hash("hi"));
        assert!(handle(&s, &t).is_ok());
        assert_eq!(fs::metadata(root.join("a")).unwrap().mode() & 0o777, 0o640);
        std::os::unix::fs::symlink(root.join("a"), root.join("b")).unwrap();
        for path in ["b", "../a", ".", "c"] {
            t.args["path"] = json!(path);
            assert!(handle(&s, &t).is_err())
        }
        fs::remove_dir_all(root).unwrap();
    }
}
