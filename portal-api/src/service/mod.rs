mod shop;
use crate::{
    domain::*,
    repository::{Store, Tx},
};
use std::sync::Arc;

#[derive(Clone)]
pub struct Portal {
    pub(crate) pool: Store,
    pub(crate) config: Arc<crate::config::Settings>,
}
impl Portal {
    pub async fn connect(url: &str, settings: crate::config::Settings) -> anyhow::Result<Self> {
        Ok(Self {
            pool: Store::connect(url).await?,
            config: Arc::new(settings),
        })
    }
    pub(crate) async fn tx(&self) -> Result<Tx> {
        self.pool.begin().await
    }
}
