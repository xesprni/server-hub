use std::{env, net::SocketAddr};
#[tokio::main]
async fn main() -> anyhow::Result<()> {
    #[cfg(not(debug_assertions))]
    {
        anyhow::ensure!(
            env::var_os("PORTAL_MAILBOX").is_none(),
            "local delivery forbidden"
        );
        anyhow::ensure!(
            env::var("P2_SANDBOX").as_deref() != Ok("1"),
            "local sandbox forbidden"
        );
    }
    let url = env::var("DATABASE_URL").map_err(|_| anyhow::anyhow!("DATABASE_URL required"))?;
    if env::args().nth(1).as_deref() == Some("migrate") {
        return portal_api::migrate(&url).await;
    }
    let bind = env::var("BIND")?.parse::<SocketAddr>()?;
    if let Some(kind @ ("hook" | "settle")) = env::args().nth(1).as_deref() {
        return portal_api::private(&url, bind, kind == "hook").await;
    }
    let settings = portal_api::config::Settings::load(bind)?;
    let api = portal_api::Portal::connect(&url, settings).await?;
    let listener = tokio::net::TcpListener::bind(bind).await?;
    axum::serve(
        listener,
        portal_api::routes(api).into_make_service_with_connect_info::<SocketAddr>(),
    )
    .await?;
    Ok(())
}
