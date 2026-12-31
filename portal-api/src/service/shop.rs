use super::Portal;
use crate::domain::*;
impl Portal {
    pub(crate) async fn shop(
        &self,
        c: Client,
        op: &str,
        mut args: V,
        command: Option<Uuid>,
    ) -> Result<V> {
        if !args.is_object() {
            return Err(Error::Invalid);
        }
        args["local"] = json!(self.config.sandbox);
        let tx = self.tx().await?;
        let mut result = tx.shop(&c, op, args, command).await?;
        tx.commit().await?;
        if op == "wallet"
            && let Some(channels) = result["channels"].as_array_mut()
        {
            channels.retain(|c| {
                c["kind"] == "balance"
                    || if c["sandbox"] == true {
                        self.config.sandbox
                    } else {
                        self.config.live
                    }
            });
        }
        Ok(result)
    }
}
