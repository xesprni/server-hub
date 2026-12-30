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
fn target(s: &V, path: &str) -> Result<(File, String)> {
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
fn version(dir: &File, name: &str) -> Result<String> {
    match inspect(dir, name)? {
        Some(mut f) => checksum(&mut f),
        None => Ok(String::new()),
    }
}
fn publish(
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
        OFlags::RDWR | OFlags::CREATE | OFlags::EXCL | OFlags::NOFOLLOW,
        Mode::from_raw_mode(0o600),
    )?);
    let result = (|| {
        write(&mut f)?;
        ensure!(checksum(&mut f)? == expected, "file checksum mismatch");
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
    if t.op == "list" {
        let paths = s["allowed"].as_array().context("missing allowlist")?;
        return Ok(json!(
            paths
                .iter()
                .filter_map(V::as_str)
                .filter(|p| target(s, p)
                    .and_then(|(dir, name)| inspect(&dir, &name))
                    .is_ok_and(|v| v.is_some()))
                .take(512)
                .collect::<Vec<_>>()
        ));
    }
    let (dir, name) = target(s, field(&t.args, "path")?)?;
    if t.op == "write" {
        let data = STANDARD.decode(field(&t.args, "body")?)?;
        ensure!(data.len() as u64 <= SMALL, "use a transfer");
        return publish(&dir, &name, field(&t.args, "version")?, &hash(&data), |f| {
            Ok(f.write_all(&data)?)
        });
    }
    let mut f = inspect(&dir, &name)?.context("missing file")?;
    let size = f.metadata()?.len();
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
pub fn expire(state: &Path) {
    let Ok(files) = fs::read_dir(state.join("parts")) else {
        return;
    };
    for file in files.flatten() {
        let name = file.file_name();
        let Some((when, key)) = name.to_str().and_then(|s| s.split_once('-')) else {
            continue;
        };
        if shared::digest(key)
            && when.parse::<i64>().is_ok_and(|n| n <= shared::now())
            && file.file_type().is_ok_and(|t| t.is_file())
        {
            let _ = fs::remove_file(file.path());
        }
    }
}
pub fn stage(state: &Path, s: &V, t: &Task) -> Result<V> {
    let v = &t.args;
    let (dir, name) = target(s, field(v, "path")?)?;
    let expected = field(v, "digest")?;
    let old = field(v, "version")?;
    let token = field(v, "id")?;
    ensure!(
        shared::digest(token)
            && shared::digest(expected)
            && v["expires"] == t.deadline
            && t.deadline > shared::now()
            && t.deadline <= shared::now() + 86400,
        "invalid transfer"
    );
    let size = v["size"].as_u64().context("size")?;
    ensure!(size <= MAX_FILE as u64, "size limit");
    let spool = state.join("parts");
    fs::create_dir_all(&spool)?;
    ensure!(spool.canonicalize()? == spool, "unsafe spool");
    let path = spool.join(format!("{}-{token}", t.deadline));
    if t.op == "file_stage" {
        let offset = v["part"]
            .as_u64()
            .and_then(|p| p.checked_mul(PART as u64))
            .context("part")?;
        let bytes = STANDARD.decode(field(v, "body")?)?;
        ensure!(
            offset < size
                && bytes.len() as u64 == (size - offset).min(PART as u64)
                && hash(&bytes) == v["checksum"],
            "part checksum mismatch"
        );
        ensure!(version(&dir, &name)? == old, "edit conflict");
        use std::os::unix::fs::OpenOptionsExt;
        if !path.exists() {
            ensure!(fs::read_dir(&spool)?.take(16).count() < 16, "spool full")
        }
        let mut file = fs::OpenOptions::new()
            .write(true)
            .create(true)
            .truncate(false)
            .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
            .mode(0o600)
            .open(path)?;
        ensure!(
            file.metadata()?.is_file() && file.metadata()?.nlink() == 1,
            "unsafe spool"
        );
        file.seek(SeekFrom::Start(offset))?;
        file.write_all(&bytes)?;
        file.sync_data()?;
        return Ok(json!({"sha256":v["checksum"],"part":v["part"]}));
    }
    ensure!(t.op == "file_finish", "invalid operation");
    let response = publish(&dir, &name, old, expected, |dest| {
        if size > 0 {
            let file = File::open(&path)?;
            ensure!(file.metadata()?.len() == size, "incomplete");
            ensure!(
                std::io::copy(&mut file.take(size), dest)? == size,
                "short file"
            );
        }
        Ok(())
    })?;
    if size > 0 {
        let _ = fs::remove_file(path);
    }
    Ok(response)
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
