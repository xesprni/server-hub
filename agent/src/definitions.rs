//! Read only locally nominated definitions. Do not send rendered Compose settings,
// environment values, Quadlet file contents or filesystem paths to the control plane.
use super::*;
use crate::service::run;
pub fn engines(cfg: &V) -> Vec<&str> {
    let mut names = cfg["engines"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(V::as_str)
        .collect::<Vec<_>>();
    names.sort_by_key(|name| (*name == "systemd", *name));
    names.dedup();
    names
}
pub fn projects(output: &str) -> Result<Vec<V>> {
    let list = serde_json::from_str::<Vec<V>>(output).context("invalid Compose project list")?;
    ensure!(list.len() <= 500, "partial: too many projects");
    list.into_iter().map(|v|{
   let name=field(&v,"Name")?;ensure!(id(name),"invalid project name");
   Ok(json!({"id":name,"runtime":"compose","source":"compose","status":v["Status"].as_str().unwrap_or("unknown"),"ready":false}))
 }).collect()
}
pub async fn compose_block(s: &V) -> Option<&'static str> {
    let Some(driver) = s["driver"].as_str() else {
        return Some("local Compose mapping missing");
    };
    let description = run(driver, &["describe"], 6).await;
    match description.as_deref() {
        Ok("image") => None,
        Ok("build") => Some("source build requires an approved external image"),
        _ => Some("Compose definition could not be verified"),
    }
}
pub async fn quadlet(s: &V) -> Result<V> {
    let service = s.clone();
    tokio::task::spawn_blocking(move || parse_quadlet(&service)).await?
}
fn parse_quadlet(s: &V) -> Result<V> {
    let file = Path::new(field(s, "quadletFile")?);
    ensure!(
        file.is_absolute()
            && file.canonicalize()? == file
            && file.extension().is_some_and(|e| e == "container")
            && file.is_file()
            && file.metadata()?.len() <= 1024 * 1024,
        "invalid local Quadlet definition"
    );
    let stem = file
        .file_stem()
        .and_then(|v| v.to_str())
        .context("invalid Quadlet name")?;
    let mut unit = format!("{stem}.service");
    let mut container = format!("systemd-{stem}");
    let mut section = false;
    let mut image = false;
    for line in fs::read_to_string(file)?.lines().map(str::trim) {
        if line.starts_with('[') {
            section = line == "[Container]";
            continue;
        }
        if !section {
            continue;
        }
        if let Some(v) = line.strip_prefix("ContainerName=") {
            container = v.trim().to_owned()
        }
        if let Some(v) = line.strip_prefix("ServiceName=") {
            unit = format!("{}.service", v.trim().trim_end_matches(".service"))
        }
        if let Some(v) = line.strip_prefix("Image=") {
            image = !v.trim().is_empty()
        }
    }
    ensure!(
        image
            && id(&unit)
            && id(&container)
            && s["name"] == unit
            && unit.to_ascii_lowercase() == unit
            && matches!(s["domain"].as_str().unwrap_or("system"), "system" | "user"),
        "Quadlet and bound unit differ"
    );
    Ok(
        json!({"unit":unit,"container":container,"manager":"systemd","domain":s["domain"].as_str().unwrap_or("system"),"definition":format!("{stem}.container")}),
    )
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn parse_before_marking_ready() {
        for s in ["{", "{}", "[{}]", "[{\"Name\":\"../bad\"}]"] {
            assert!(projects(s).is_err());
        }
        assert_eq!(
            projects(r#"[{"Name":"api","Status":"running"}]"#).unwrap()[0]["runtime"],
            "compose"
        );
        assert_eq!(
            engines(&json!({"engines":["systemd","docker","podman","docker","systemd"]})),
            vec!["docker", "podman", "systemd"]
        );
    }
}
