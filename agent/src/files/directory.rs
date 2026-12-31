//! Local file policy. Only named subtrees and named suffixes opt into live directory browsing.
use super::*;
use rustix::fs::{Dir, Mode, OFlags, openat};
use std::{collections::BTreeSet, fs::File};
const DIRECTORY: OFlags = OFlags::DIRECTORY
    .union(OFlags::NOFOLLOW)
    .union(OFlags::RDONLY)
    .union(OFlags::CLOEXEC);
fn policies(s: &V) -> impl Iterator<Item = &V> {
    s["fileTrees"].as_array().into_iter().flatten()
}
fn covers(tree: &V, path: &str) -> bool {
    let Some(root) = tree["root"].as_str() else {
        return false;
    };
    let Some(relative) = path
        .strip_prefix(root)
        .and_then(|rest| rest.strip_prefix('/'))
    else {
        return false;
    };
    shared::files::relative_file(root)
        && relative.split('/').count() <= tree["depth"].as_u64().unwrap_or(1).min(8) as usize
}
pub fn permits(s: &V, path: &str) -> bool {
    if !shared::files::relative_file(path) {
        return false;
    }
    if s["allowed"]
        .as_array()
        .is_some_and(|names| names.iter().any(|v| v == path))
    {
        return true;
    }
    let Some((_, suffix)) = path.rsplit_once('.') else {
        return false;
    };
    id(suffix)
        && policies(s).any(|tree| {
            covers(tree, path)
                && tree["extensions"]
                    .as_array()
                    .is_some_and(|l| l.iter().any(|v| v == suffix))
        })
}
fn inside_tree(s: &V, path: &str) -> bool {
    let Some(file) = path.strip_suffix('/') else {
        return false;
    };
    shared::files::relative_file(file)
        && policies(s).any(|tree| covers(tree, &format!("{file}/entry")))
}
fn enter(s: &V, name: &str) -> Result<File> {
    let mut d = io::root(s)?;
    if !name.is_empty() {
        ensure!(shared::files::relative_file(name), "invalid directory");
        for part in name.split('/') {
            d = File::from(openat(&d, part, DIRECTORY, Mode::empty())?)
        }
    }
    Ok(d)
}
pub fn list(s: &V, t: &Task) -> Result<V> {
    let folder = t.args["path"].as_str().unwrap_or("");
    let prefix = if folder.is_empty() {
        String::new()
    } else {
        format!("{folder}/")
    };
    let mut paths = BTreeSet::new();
    // Preserve exact-file grants. No directory enumeration for legacy allowlists.
    for name in s["allowed"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(V::as_str)
        .filter(|p| p.starts_with(&prefix))
        .take(512)
    {
        if io::target(s, name)
            .and_then(|(dir, key)| io::inspect(&dir, &key))
            .is_ok_and(|f| f.is_some())
        {
            paths.insert(name.to_owned());
        }
    }
    for tree in policies(s) {
        if let Some(root) = tree["root"]
            .as_str()
            .filter(|r| r.starts_with(&prefix) && *r != folder)
            && enter(s, root).is_ok()
        {
            paths.insert(format!("{root}/"));
        }
    }
    if !folder.is_empty() && inside_tree(s, &prefix) {
        let dir = enter(s, folder)?;
        let mut entries = Dir::read_from(&dir)?;
        for (n, entry) in entries.by_ref().enumerate() {
            ensure!(n < 65536, "directory scan limit");
            let entry = entry?;
            let Some(name) = entry.file_name().to_str().ok().filter(|s| id(s)) else {
                continue;
            };
            let path = format!("{prefix}{name}");
            if matches!(
                entry.file_type(),
                rustix::fs::FileType::Directory | rustix::fs::FileType::Unknown
            ) && inside_tree(s, &format!("{path}/"))
                && openat(&dir, name, DIRECTORY, Mode::empty()).is_ok()
            {
                paths.insert(format!("{path}/"));
            } else if permits(s, &path) && io::inspect(&dir, name).is_ok_and(|f| f.is_some()) {
                paths.insert(path);
            }
            ensure!(paths.len() <= 512, "directory too large");
        }
    }
    Ok(json!(paths))
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn path_boundaries() {
        let p = json!({"fileTrees":[{"root":"audit","depth":2,"extensions":["txt"]}]});
        assert!(permits(&p, "audit/jan/a.txt"));
        for n in [
            "audit/secret.key",
            "audit/a/b/c.txt",
            "auditx/s.txt",
            "audit/../secret.txt",
            "audit/.config.txt",
        ] {
            assert!(!permits(&p, n))
        }
    }
}
