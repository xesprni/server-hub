//! No extraction, execution or traversal. Bound both streams and verify the entire selected Git subtree.
use super::super::domain::*;
use crate::domain::{BAD, Result, V, ensure};
use flate2::read::GzDecoder;
use sha1::{Digest, Sha1};
use std::{collections::BTreeMap, io::Read};

pub(super) fn decode(
    origin: Origin,
    sha: String,
    tree: String,
    license: String,
    idx: V,
    bytes: Vec<u8>,
) -> Result<Snapshot> {
    ensure(idx["truncated"] == false && idx["sha"] == tree, BAD)?;
    let rows = idx["tree"].as_array().ok_or(BAD)?;
    ensure(!rows.is_empty() && rows.len() <= MAX_FILES, BAD)?;
    let mut expected = BTreeMap::new();
    let mut total = 0;
    for row in rows {
        let path = field(row, "path")?;
        ensure(path_allowed(path), BAD)?;
        if row["type"] == "tree" && row["mode"] == "040000" {
            continue;
        }
        let size = row["size"].as_u64().ok_or(BAD)?;
        ensure(
            row["type"] == "blob" && row["mode"] == "100644" && size <= MAX_FILE as u64,
            BAD,
        )?;
        total += size;
        ensure(
            total <= MAX_TOTAL as u64
                && expected.insert(path, (size, field(row, "sha")?)).is_none(),
            BAD,
        )?;
    }
    let mut raw = BTreeMap::new();
    let root = format!("{}-{sha}", origin.repo.split('/').nth(1).ok_or(BAD)?);
    let prefix = format!("{}/", origin.path);
    let gzip = GzDecoder::new(bytes.as_slice()).take(512 << 20);
    let mut archive = tar::Archive::new(gzip);
    for (count, entry) in archive.entries().map_err(|_| BAD)?.enumerate() {
        ensure(count < 250_000, BAD)?;
        let mut entry = entry.map_err(|_| BAD)?;
        let kind = entry.header().entry_type();
        if kind.is_pax_global_extensions() {
            ensure(entry.size() < 256, BAD)?;
            let mut tag = String::new();
            entry.read_to_string(&mut tag).map_err(|_| BAD)?;
            ensure(tag.trim().ends_with(&format!(" comment={sha}")), BAD)?;
            continue;
        }
        if kind.is_dir() {
            continue;
        }
        let name = std::str::from_utf8(&entry.path_bytes())
            .map_err(|_| BAD)?
            .to_owned();
        let (repo, path) = name.split_once('/').ok_or(BAD)?;
        ensure(
            repo.eq_ignore_ascii_case(&root) && !path.split('/').any(|x| x == ".."),
            BAD,
        )?;
        let Some(path) = path.strip_prefix(&prefix) else {
            continue;
        };
        ensure(kind.is_file(), BAD)?;
        let (size, id) = expected.remove(path).ok_or(BAD)?;
        ensure(size == entry.size(), BAD)?;
        let mut data = Vec::with_capacity(size as usize);
        entry.read_to_end(&mut data).map_err(|_| BAD)?;
        let mut git = Sha1::new();
        git.update(format!("blob {size}\0"));
        git.update(&data);
        ensure(
            data.len() == size as usize && format!("{:x}", git.finalize()) == id,
            BAD,
        )?;
        if origin.accepts(path) {
            let body = String::from_utf8(data).map_err(|_| BAD)?;
            ensure(!body.contains('\0'), BAD)?;
            raw.insert(path.to_owned(), body);
        }
    }
    let mut gzip = archive.into_inner();
    std::io::copy(&mut gzip, &mut std::io::sink()).map_err(|_| BAD)?;
    ensure(expected.is_empty() && gzip.limit() > 0, BAD)?;
    let mut snapshot = validate(&origin, sha, tree, license, raw)?;
    snapshot.summary["verifiedFiles"] =
        serde_json::json!(rows.iter().filter(|r| r["type"] == "blob").count());
    Ok(snapshot)
}
