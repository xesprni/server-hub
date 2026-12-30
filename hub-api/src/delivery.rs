//! Persistent SMTP retries; an SMTP destination can only come from operator configuration.
use hub_api::*;
use lettre::{
    AsyncSmtpTransport, AsyncTransport, Message, Tokio1Executor,
    transport::smtp::authentication::Credentials,
};
use std::{env, time::Duration};
pub async fn mail(pool: &PgPool) -> anyhow::Result<()> {
    let transport = if let Ok(port) = env::var("SMTP_TEST_PORT") {
        // The test transport is hard-bound to loopback with no credentials.
        anyhow::ensure!(env::var_os("SMTP_HOST").is_none() && env::var_os("SMTP_PASS").is_none());
        AsyncSmtpTransport::<Tokio1Executor>::builder_dangerous("127.0.0.1").port(port.parse()?)
    } else if let Ok(host) = env::var("SMTP_HOST") {
        AsyncSmtpTransport::<Tokio1Executor>::relay(&host)?.credentials(Credentials::new(
            env::var("SMTP_USER")?,
            env::var("SMTP_PASS")?,
        ))
    } else {
        return Ok(());
    };
    let transport = transport.timeout(Some(Duration::from_secs(5))).build();
    let recipients: V =
        serde_json::from_str(&env::var("SMTP_ROUTES").unwrap_or_else(|_| "{}".to_owned()))?;
    let default = env::var("SMTP_TO")?;
    let claims=sqlx::query("update incidents set mail_attempts=mail_attempts+1,retry_at=$1+90
      where id in (select id from incidents where delivered is null and retry_at<=$1 and data->'channels' ? 'smtp'
      and data->>'muted'='false' order by data->>'at' limit 10 for update skip locked) returning id,data,mail_attempts")
      .bind(now()).fetch_all(pool).await?;
    for r in claims {
        let event = r.get::<V, _>("data");
        let id = r.get::<&str, _>("id");
        let attempt = r.get::<i32, _>("mail_attempts");
        let recipient = event["recipient"].as_str().unwrap_or("default");
        let to = recipients[recipient].as_str().unwrap_or(&default);
        let message = Message::builder()
            .from(env::var("SMTP_FROM")?.parse()?)
            .to(to.parse()?)
            .message_id(Some(format!("<{id}@hub.invalid>")))
            .subject("Server Hub incident")
            .body(event.to_string())?;
        let sent = transport.send(message).await.is_ok();
        sqlx::query("update incidents set delivered=$2,retry_at=$3 where id=$1")
            .bind(id)
            .bind(sent.then(now))
            .bind(now() + 2_i64.pow(attempt.min(10) as u32))
            .execute(pool)
            .await?;
    }
    Ok(())
}
