//! Built only with the explicit debug feature. No provider hosts are contacted.
use super::*;
use crate::payments::domain::verify::stripe_sign;
use data_encoding::BASE64;
use ring::{rand::SystemRandom, signature};
pub(in crate::payments) struct Sandbox;
#[async_trait]
impl Gateway for Sandbox {
    async fn create(&self, c: &Context<'_>) -> Result<V> {
        let j = c.job;
        let id = field(j, "intent")?;
        let quote = match field(c.ch(), "kind")? {
            "crypto" => {
                let asset = field(j, "asset")?;
                let precision = scale(asset, field(j, "network")?)?;
                let minor = field(j, "amount")?
                    .parse::<u128>()
                    .map_err(|_| Error::Invalid)?;
                // Deterministic synthetic rate in cents per coin. Round up to an atomic unit.
                let rate = match asset {
                    "BTC" => 6000000,
                    "ETH" => 300000,
                    _ => 100u128,
                };
                let atoms = (minor * 10u128.pow(precision)).div_ceil(rate).to_string();
                json!({"address":format!("sandbox-{id}"),"uri":format!("sandbox:{id}?asset={asset}&atoms={atoms}"),
 "atoms":atoms,"decimals":precision,"rate":{"minor":rate.to_string(),"atoms":10u128.pow(precision).to_string()}})
            }
            "wise" => {
                json!({"account":c.ch()["settings"]["account"],"beneficiary":c.ch()["settings"]["beneficiary"],"instructions":c.ch()["settings"]["instructions"]})
            }
            "stripe" => json!({}),
            _ => return Err(Error::Invalid),
        };
        Ok(json!({"external_id":id,"quote":quote}))
    }
    async fn lookup(&self, c: &Context<'_>) -> Result<V> {
        let j = c.job;
        let doc = &j["test"];
        if doc.get("state").is_some()
            && (!matches!(j["job"].as_str(), Some("expire" | "cancel")) || doc["state"] == "paid")
        {
            return Ok(doc.clone());
        }
        Ok(c.fact(
            match field(j, "job")? {
                "cancel" => "canceled",
                "expire" => "expired",
                _ => "pending",
            },
            c.target()?,
        ))
    }
    async fn refund(&self, c: &Context<'_>) -> Result<V> {
        Ok(json!({"state":"succeeded","external_id":c.job["refund"]}))
    }
}
pub(in crate::payments) fn prepare(c: &Context<'_>) -> Result<V> {
    let j = c.job;
    let scenario = field(&j["test"], "request")?;
    let id = c.target()?;
    let state = match scenario {
        "confirming" => "confirming",
        "manual" => "review",
        "failure" => "failed",
        "timeout" => "expired",
        "success" | "short" | "wrong_chain" | "late" | "replay" => "paid",
        "tamper" => "pending",
        _ => return Err(Error::Invalid),
    };
    let mut fact = c.fact(state, id);
    for k in ["asset", "network"] {
        fact[k] = j[k].clone();
    }
    for k in ["address", "atoms"] {
        fact[k] = j["quote"][k].clone();
    }
    fact["final"] = json!(state == "paid");
    fact["balance"] = c.ch()["settings"]["balance"].clone();
    fact["at"] =
        json!(chrono::Utc::now() + chrono::Duration::days(i64::from(scenario == "late") * 2));
    if scenario == "short" {
        fact["amount"] = json!("0")
    }
    if scenario == "wrong_chain" {
        fact["network"] = json!("other")
    }
    Ok(json!({"response":fact,"scenario":scenario,"command":j["command"]}))
}
fn wise_sign(raw: &[u8], key: &str) -> Result<String> {
    let key = BASE64.decode(key.as_bytes()).map_err(|_| Error::Invalid)?;
    let rsa = signature::RsaKeyPair::from_pkcs8(&key).map_err(|_| Error::Invalid)?;
    let mut buf = vec![0; rsa.public().modulus_len()];
    rsa.sign(
        &signature::RSA_PKCS1_SHA256,
        &SystemRandom::new(),
        raw,
        &mut buf,
    )
    .map_err(|_| Error::Invalid)?;
    Ok(BASE64.encode(&buf))
}
pub(in crate::payments) async fn notify(c: &Context<'_>) -> Result<()> {
    let scenario = field(&c.job["test"], "request")?;
    let id = c.target()?;
    let event = field(c.job, "command")?;
    let hook = format!("{}/webhooks/{}", c.callback, field(c.ch(), "id")?);
    let send = c
        .client
        .post(hook)
        .header("Content-Type", "application/json");
    let (send, mut data) = match field(c.ch(), "kind")? {
        "stripe" => {
            let body=json!({"livemode":false,"id":event,"type":"checkout.session.completed","account":c.merchant()?,"data":{"object":{"id":id}}}).to_string();
            let t = shared::now();
            let sig = stripe_sign(body.as_bytes(), t, c.key);
            (
                send.header("stripe-signature", format!("t={t},v1={sig}")),
                body,
            )
        }
        "wise" => {
            let body=json!({"event_type":"incoming-transfer#credited","event_id":event,"data":{"incoming_transfer_id":id}}).to_string();
            (
                send.header("x-delivery-id", event)
                    .header("x-signature-sha256", wise_sign(body.as_bytes(), c.key)?),
                body,
            )
        }
        "crypto" => {
            let mut v = json!({"uuid":id,"order_id":c.job["reference"],"update":event}).to_string();
            let sign = crypto_sign(v.as_bytes(), c.key);
            v.pop();
            v.push_str(&format!(",\"sign\":\"{sign}\"}}"));
            (send, v)
        }
        _ => return Err(Error::Invalid),
    };
    if scenario == "tamper" {
        data = data.replace(id, "changed");
    }
    let request = send.body(data);
    for _ in 0..if scenario == "replay" { 2 } else { 1 } {
        let res = request
            .try_clone()
            .ok_or(Error::Invalid)?
            .send()
            .await
            .map_err(|_| Error::Unavailable)?;
        check(res.status().as_u16() == if scenario == "tamper" { 403 } else { 204 })?;
    }
    Ok(())
}
