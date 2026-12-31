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
        let result = tx.shop(&c, op, args, command).await?;
        tx.commit().await?;
        Ok(result)
    }
}
