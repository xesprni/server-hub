use super::*;
pub async fn upgrade(agent: &Agent, t: &Task) -> Result<V> {
    let digest = field(&t.args, "digest")?;
    let path = field(&agent.config["upgrades"], digest)?;
    ensure!(
        env::var_os("HUB_SUPERVISED").is_some(),
        "upgrade requires supervisor"
    );
    ensure!(
        Path::new(path).is_absolute() && !path.contains(['\r', '\n']),
        "invalid candidate path"
    );
    artifacts::verified(Path::new(path), digest).await?;
    let version = run(path, &["--version"], 10).await?;
    ensure!(
        version == field(&t.args, "version")?,
        "upgrade version mismatch"
    );
    atomic(
        &agent.state.join("next-task"),
        t.id.to_string().as_bytes(),
        0o600,
    )?;
    atomic(&agent.state.join("next-digest"), digest.as_bytes(), 0o600)?;
    atomic(&agent.state.join("next"), path.as_bytes(), 0o600)?;
    Ok(json!({"staged":version}))
}
