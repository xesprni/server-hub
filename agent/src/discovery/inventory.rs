use super::*;

pub fn record(runtime: &str, line: &str) -> Option<V> {
    let mut parts = line.split('|');
    let name = parts.next()?;
    if !id(name) {
        return None;
    }
    let project = parts.next().unwrap_or_default();
    let service = parts.next().unwrap_or_default();
    let unit = parts.next().unwrap_or_default();
    let source = if id(project) && id(service) {
        format!("{project}.{service}")
    } else if id(unit) {
        unit.to_owned()
    } else {
        format!("{runtime}.{name}")
    };
    let stable = if id(&source) {
        source.clone()
    } else {
        shared::hash(&source)
    };
    Some(
        json!({"id":stable,"runtime":runtime,"source":source,"container":name,"unit":unit,"project":project,
        "service":service,"status":parts.next(),"version":parts.next(),"ready":false}),
    )
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn stable_names() {
        let a = record("docker", "web-1|site|web||running|rev1").unwrap();
        let b = record("docker", "web-2|site|web||running|rev2").unwrap();
        assert_eq!(a["id"], b["id"]);
        assert_ne!(
            a["id"],
            record("docker", "db|site|db||running|rev1").unwrap()["id"]
        );
        assert_eq!(
            record("podman", "db|||db.service|running|rev1").unwrap()["id"],
            "db.service"
        );
    }
}
