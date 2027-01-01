use super::domain::{field, money, scale, units, verify::crypto_sign};
use crate::domain::*;
use async_trait::async_trait;
use reqwest::{Client, RequestBuilder};
use std::time::Duration;
mod crypto;
#[cfg(all(feature = "sandbox", debug_assertions))]
pub(super) mod sandbox;
mod stripe;
mod wise;
pub(super) use {crypto::Crypto, stripe::Stripe, wise::Wise};
pub(super) struct Context<'a> {
    pub client: &'a Client,
    pub key: &'a str,
    pub job: &'a V,
    pub origin: &'a str,
    pub callback: &'a str,
}
impl Context<'_> {
    fn ch(&self) -> &V {
        &self.job["channel"]
    }
    fn merchant(&self) -> Result<&str> {
        field(self.ch(), "merchant")
    }
    fn target(&self) -> Result<&str> {
        if self.job["job"] == "event" {
            field(self.job, "lookup")
        } else {
            field(self.job, "external_id")
        }
    }
    fn fact(&self, state: &str, tx: &str) -> V {
        let j = self.job;
        json!({"provider":self.ch()["kind"],"merchant":self.ch()["merchant"],"environment":self.ch()["environment"],
  "currency":"USD","state":state,"zero_verified":matches!(state,"expired"|"failed"|"canceled"),
        "amount":if matches!(state,"expired"|"failed"|"canceled") {json!("0")}else{j["amount"].clone()},"transaction":tx,"reference":j["reference"],"external_id":j["external_id"]})
    }
    fn instructions(&self) -> V {
        let s = &self.ch()["settings"];
        json!({"external_id":self.job["reference"],"quote":{"account":s["account"],"beneficiary":s["beneficiary"],"instructions":s["instructions"]}})
    }
}
#[async_trait]
pub(super) trait Gateway: Send + Sync {
    async fn create(&self, c: &Context<'_>) -> Result<V>;
    async fn lookup(&self, c: &Context<'_>) -> Result<V>;
    // Resolve the immutable provider identity before the dispatch permit.
    async fn prepare_return(&self, _c: &Context<'_>) -> Result<V> {
        Ok(V::Null)
    }
    async fn refund(&self, c: &Context<'_>) -> Result<V>;
}
pub(super) fn transport(local: bool) -> anyhow::Result<Client> {
    Ok(Client::builder()
        .no_proxy()
        .https_only(!local)
        .redirect(reqwest::redirect::Policy::none())
        .connect_timeout(Duration::from_secs(4))
        .timeout(Duration::from_secs(9))
        .build()?)
}
async fn read(request: RequestBuilder) -> Result<Vec<u8>> {
    let mut response = request.send().await.map_err(|_| Error::Unavailable)?;
    if !response.status().is_success() {
        return Err(
            if response.status().is_server_error()
                || matches!(response.status().as_u16(), 408 | 425 | 429)
            {
                Error::Unavailable
            } else {
                Error::Invalid
            },
        );
    }
    let mut data = vec![];
    while let Some(chunk) = response.chunk().await.map_err(|_| Error::Unavailable)? {
        if data.len() + chunk.len() > 524288 {
            return Err(Error::Invalid);
        }
        data.extend_from_slice(&chunk)
    }
    Ok(data)
}
async fn send(request: RequestBuilder) -> Result<V> {
    serde_json::from_slice(&read(request).await?).map_err(|_| Error::Invalid)
}
fn check(test: bool) -> Result<()> {
    if test { Ok(()) } else { Err(Error::Invalid) }
}
fn remote(base: &str, path: &str) -> Result<url::Url> {
    let root = url::Url::parse(base).map_err(|_| Error::Invalid)?;
    let url = root.join(path).map_err(|_| Error::Invalid)?;
    check(root.origin() == url.origin())?;
    Ok(url)
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    #[tokio::test]
    async fn transient_and_rejected_responses() {
        for status in [403, 408, 429, 500, 503] {
            let socket = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
            let url = format!("http://{}/", socket.local_addr().unwrap());
            let server = tokio::spawn(async move {
                let (mut stream, _) = socket.accept().await.unwrap();
                let mut buffer = [0u8; 1024];
                assert!(stream.read(&mut buffer).await.unwrap() > 0);
                stream.write_all(format!("HTTP/1.1 {status} Test\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").as_bytes()).await.unwrap();
            });
            let result = read(transport(true).unwrap().get(url)).await;
            assert_eq!(matches!(result, Err(Error::Unavailable)), status != 403);
            server.await.unwrap();
        }
    }
}
