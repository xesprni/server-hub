use super::*;
impl Subscription {
    pub fn parse(v: &V, old: Option<Self>) -> Result<Self> {
        let mut base = match old {
            Some(o) => {
                json!({"name":o.name,"enabled":o.enabled,"expires":o.expires,"quota":o.quota,"period":o.period,"nodes":o.nodes,"groups":o.groups})
            }
            None => json!({"enabled":true,"period":0,"quota":0,"expires":0,"nodes":[],"groups":[]}),
        };
        base.as_object_mut()
            .ok_or(BAD)?
            .extend(v.as_object().ok_or(BAD)?.clone());
        let period = num(&base, "period")?;
        ensure(period == 0 || period >= 60, BAD)?;
        let nodes: Vec<i64> = serde_json::from_value(base["nodes"].clone()).map_err(|_| BAD)?;
        ensure(
            nodes.len() <= 500
                && nodes.iter().all(|n| *n > 0)
                && nodes.iter().collect::<std::collections::HashSet<_>>().len() == nodes.len(),
            BAD,
        )?;
        Ok(Self {
            name: string(&base, "name")?.into(),
            enabled: base["enabled"].as_bool().ok_or(BAD)?,
            expires: num(&base, "expires")?,
            quota: num(&base, "quota")?,
            period,
            nodes,
            groups: names(&base, "groups")?,
        })
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn patch_preserves_grants_and_rejects_invalid_period() {
        let base =
            Subscription::parse(&json!({"name":"work","nodes":[3],"quota":9}), None).unwrap();
        let edited = Subscription::parse(&json!({"enabled":false}), Some(base)).unwrap();
        assert_eq!(edited.nodes, vec![3]);
        assert_eq!(edited.quota, 9);
        assert!(!edited.enabled);
        assert!(Subscription::parse(&json!({"name":"work","period":59}), None).is_err());
        assert!(Subscription::parse(&json!({"name":"work","nodes":[5,5]}), None).is_err());
    }
}
