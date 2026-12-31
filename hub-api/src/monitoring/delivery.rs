use super::integration::mail::Sender;
use super::*;
pub(crate) fn mail_configured() -> bool {
    Sender::configured()
}
impl Hub {
    pub(crate) async fn mail(&self) -> anyhow::Result<()> {
        let mailer = Sender::new()?;
        for item in self.store.claim_mail(now()).await? {
            let ok = mailer.send(&item).await.is_ok();
            let sent = if ok {
                Some(now())
            } else if i64::from(item.attempt) >= setting("MAIL_ATTEMPTS", 8).min(20) {
                Some(-1)
            } else {
                None
            };
            if !ok {
                eprintln!(
                    "SMTP delivery failed (attempt {}, terminal {})",
                    item.attempt,
                    sent.is_some()
                )
            }
            self.store.mail_results(vec![json!({"id":item.id,"attempt":item.attempt,"sent":sent,"retry_at":now()+2_i64.pow(item.attempt.min(10) as u32)})]).await?;
        }
        Ok(())
    }
}
use crate::config::setting;
