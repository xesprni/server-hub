//! Persistent SMTP retries; an SMTP destination can only come from operator configuration.
use crate::{domain::V, monitoring::Mail};
use lettre::{
    AsyncSmtpTransport, AsyncTransport, Message, Tokio1Executor,
    transport::smtp::authentication::Credentials,
};
use std::{env, time::Duration};

pub struct Sender {
    transport: AsyncSmtpTransport<Tokio1Executor>,
    recipients: V,
    default: String,
    from: String,
}
impl Sender {
    pub fn configured() -> bool {
        env::var_os("SMTP_HOST").is_some() || Self::lab_port().is_some()
    }
    #[cfg(feature = "lab")]
    fn lab_port() -> Option<String> {
        env::var("SMTP_TEST_PORT").ok()
    }
    #[cfg(not(feature = "lab"))]
    fn lab_port() -> Option<String> {
        None
    }
    pub fn new() -> anyhow::Result<Self> {
        let transport = if let Some(port) = Self::lab_port() {
            // The test transport is hard-bound to loopback with no credentials.
            anyhow::ensure!(
                env::var_os("SMTP_HOST").is_none() && env::var_os("SMTP_PASS").is_none()
            );
            AsyncSmtpTransport::<Tokio1Executor>::builder_dangerous("127.0.0.1").port(port.parse()?)
        } else if let Ok(host) = env::var("SMTP_HOST") {
            AsyncSmtpTransport::<Tokio1Executor>::relay(&host)?.credentials(Credentials::new(
                env::var("SMTP_USER")?,
                env::var("SMTP_PASS")?,
            ))
        } else {
            anyhow::bail!("mail disabled");
        };
        let transport = transport.timeout(Some(Duration::from_secs(5))).build();
        let recipients: V =
            serde_json::from_str(&env::var("SMTP_ROUTES").unwrap_or_else(|_| "{}".to_owned()))?;
        let default = env::var("SMTP_TO")?;

        Ok(Self {
            transport,
            recipients,
            default,
            from: env::var("SMTP_FROM")?,
        })
    }
    pub async fn send(&self, mail: &Mail) -> anyhow::Result<()> {
        let id = &mail.id;
        let recipient = mail.event["recipient"].as_str().unwrap_or("default");
        let to = self.recipients[recipient].as_str().unwrap_or(&self.default);
        let message = Message::builder()
            .from(self.from.parse()?)
            .to(to.parse()?)
            .message_id(Some(format!("<{id}@hub.invalid>")))
            .subject("Server Hub incident")
            .body(mail.event.to_string())?;
        self.transport.send(message).await?;
        Ok(())
    }
}
