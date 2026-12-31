#[tokio::main]
async fn main() -> anyhow::Result<()> {
    anyhow::ensure!(
        std::env::args().nth(1).as_deref() == Some("migrate"),
        "expected migrate"
    );
    portal_api::migrate(&std::env::var("DATABASE_URL")?).await
}
