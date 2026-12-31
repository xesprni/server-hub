//! Agent-private spool lifecycle and checked multipart assembly.
use super::io::{publish, target, version};
use super::*;
use base64::{Engine, engine::general_purpose::STANDARD};
use shared::{
    files::{MAX_FILE, PART},
    hash,
};
use std::{
    io::{Read, Seek, SeekFrom, Write},
    os::unix::fs::MetadataExt,
};
pub fn expire(state: &Path, active: Option<&[V]>) {
    if !state
        .join("parts")
        .canonicalize()
        .is_ok_and(|p| p == state.join("parts"))
    {
        return;
    }
    let Ok(files) = fs::read_dir(state.join("parts")) else {
        return;
    };
    for file in files.flatten() {
        let name = file.file_name();
        let Some((when, key)) = name.to_str().and_then(|s| s.split_once('-')) else {
            continue;
        };
        if shared::digest(key)
            && when.parse::<i64>().is_ok_and(|n| {
                n <= shared::now() || active.is_some_and(|list| !list.iter().any(|s| s == key))
            })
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
        let body = field(v, "body")?;
        ensure!(body.len() <= ((PART + 2) / 3 * 4) as usize, "part limit");
        let bytes = STANDARD.decode(body)?;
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
            use std::os::unix::fs::OpenOptionsExt;
            let file = fs::OpenOptions::new()
                .read(true)
                .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK | libc::O_CLOEXEC)
                .open(&path)?;
            let metadata = file.metadata()?;
            ensure!(metadata.is_file() && metadata.nlink() == 1, "unsafe spool");
            ensure!(file.metadata()?.len() == size, "incomplete");
            ensure!(
                std::io::copy(&mut file.take(size), dest)? == size,
                "short file"
            );
        }
        Ok(())
    });
    if size > 0 {
        let _ = fs::remove_file(path);
    }
    response
}
