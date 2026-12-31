//! Shared local process adapter. No deployment policy.
use super::*;
use std::process::Stdio;
use tokio::{io::AsyncReadExt, process::Command, time::timeout};
pub async fn run(program: &str, args: &[&str], limit: u64) -> Result<String> {
    let mut child = Command::new(program)
        .args(args)
        .env_remove("ENROLLMENT")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .kill_on_drop(true)
        .spawn()
        .context("adapter unavailable")?;
    let mut out = child.stdout.take().context("adapter output")?;
    timeout(Duration::from_secs(limit), async {
        let mut data = vec![];
        let tail = args.contains(&"logs") || program == "journalctl";
        let cap = if matches!(
            args.first().copied(),
            Some("list" | "list-units" | "ps" | "compose")
        ) || matches!(program, "netstat" | "ss" | "ioreg")
        {
            1_048_576
        } else {
            65536
        };
        let mut buffer = [0u8; 8192];
        loop {
            let n = out.read(&mut buffer).await?;
            if n == 0 {
                break;
            }
            data.extend_from_slice(&buffer[..n]);
            if data.len() > cap {
                ensure!(tail, "adapter output too large");
                data.drain(..data.len() - cap);
            }
        }
        ensure!(child.wait().await?.success(), "adapter check failed");
        Ok(String::from_utf8_lossy(&data).trim().to_string())
    })
    .await
    .context("adapter timeout")?
}
pub(super) async fn status(s: &V) -> Result<String> {
    run(field(s, "driver")?, &["status"], 6).await
}
