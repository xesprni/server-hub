pub async fn migrate(url: &str, names: Vec<&str>) -> anyhow::Result<()> {
    hub_database::migrate(url, "portal_runtime", &names).await
}
