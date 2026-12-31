//! File policy and transfer limits shared by both ends.
use crate::id;
pub const PART: i64 = 128 * 1024;
pub const MAX_FILE: i64 = 32 * 1024 * 1024;
pub fn relative_file(path: &str) -> bool {
    path.len() <= 320 && path.split('/').all(id) && path.split('/').count() <= 12
}
