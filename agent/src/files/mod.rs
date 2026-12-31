use super::*;
mod directory;
mod io;
mod spool;
pub(crate) use spool::expire;

/// Do not block control polling while the filesystem is busy.
pub(crate) async fn execute(state: &Path, s: &V, t: &Task) -> Result<V> {
    let state = state.to_owned();
    let s = s.clone();
    let task = t.clone();
    tokio::task::spawn_blocking(move || {
        if matches!(task.op.as_str(), "file_stage" | "file_finish") {
            spool::stage(&state, &s, &task)
        } else {
            io::handle(&s, &task)
        }
    })
    .await?
}
