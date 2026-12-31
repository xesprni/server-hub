use super::*;
pub(super) async fn manage(tx: &Tx, a: &Actor, op: &str, v: &V) -> Result<V> {
    a.require("admin")?;
    ensure(crate::config::display_enabled(), MISSING)?;
    if op == "displays" {
        return tx.displays().await;
    }
    tx.serialize("display:grants").await?;
    if op == "disableDisplays" {
        ensure(v["confirmed"] == true, BAD)?;
        return Ok(json!({"revoked":tx.revoke_displays().await?}));
    }
    let name = key(v, "name")?;
    if op == "revokeDisplay" {
        tx.revoke_display(name).await?;
        return Ok(json!({"ok":true}));
    }
    let groups = names(v, "groups")?;
    let days = num(v, "days")?;
    ensure(!groups.is_empty() && (1..=365).contains(&days), BAD)?;
    let secret = token();
    tx.grant_display(name.to_owned(), hash(&secret), groups, now() + days * 86400)
        .await?;
    Ok(json!({"key":secret}))
}
fn project(row: &V) -> V {
    let percent = |k: &str| {
        row[k]
            .as_f64()
            .filter(|n| (0.0..=100.).contains(n))
            .map(|n| n.round() as u8)
    };
    json!({"online":row["online"].as_bool(),"cpu":percent("cpu"),"memory":percent("memory"),"disk":percent("disk")})
}
impl Hub {
    async fn display_scope(&self, digest: &str) -> Result<Vec<Host>> {
        ensure(crate::config::display_enabled(), MISSING)?;
        let tx = self.store.begin().await?;
        let groups = tx.display_groups(digest).await?;
        let viewer = Actor {
            name: String::new(),
            role: String::new(),
            groups,
            perms: vec!["monitor".into()],
            menus: vec![],
            scope: String::new(),
        };
        let hosts = overview::visible(&tx, &viewer).await?;
        tx.commit().await?;
        Ok(hosts)
    }
    // The fingerprint is server-only. Any change invalidates an existing subscription.
    pub(super) async fn display_stamp(&self, digest: &str) -> Result<String> {
        let hosts = self.display_scope(digest).await?;
        Ok(stamp(&hosts))
    }
    pub(super) async fn display(
        &self,
        digest: &str,
        expected: Option<&str>,
    ) -> Result<(String, V)> {
        self.authenticated(digest)?;
        let hosts = self.display_scope(digest).await?;
        let version = stamp(&hosts);
        ensure(expected.is_none_or(|v| v == version), DENY)?;
        let data = overview::readings(&hosts).await?;
        ensure(self.display_stamp(digest).await? == version, DENY)?;
        let rows = hosts
            .iter()
            .map(|h| project(data.get(&h.id).unwrap_or(&V::Null)))
            .collect::<Vec<_>>();
        Ok((version, json!({"rows":rows})))
    }
}
fn stamp(hosts: &[Host]) -> String {
    hash(
        json!(
            hosts
                .iter()
                .map(|h| (&h.id, h.generation, &h.grp))
                .collect::<Vec<_>>()
        )
        .to_string(),
    )
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn projection_uses_only_typed_values() {
        let row = json!({"id":"private","grp":"private","cpu":"private","online":"private","disk":101,"memory":74.5,"other":{"label":"private"}});
        assert_eq!(
            project(&row),
            json!({"online":null,"cpu":null,"memory":75,"disk":null})
        );
    }
}
