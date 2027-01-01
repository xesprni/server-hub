use super::*;
use serde::Deserialize;
pub(in crate::payments) struct Wise;
fn url(path: &str) -> Result<url::Url> {
    remote("https://api.wise.com/", &format!("2026Q4/{path}"))
}
#[derive(Deserialize)]
struct Incoming {
    amounts: Amounts,
}
#[derive(Deserialize)]
struct Amounts {
    credited: Credit,
}
#[derive(Deserialize)]
struct Credit {
    value: Box<serde_json::value::RawValue>,
    currency: String,
}
#[async_trait]
impl Gateway for Wise {
    async fn create(&self, c: &Context<'_>) -> Result<V> {
        Ok(c.instructions())
    }
    async fn lookup(&self, c: &Context<'_>) -> Result<V> {
        if c.job["job"] != "event" {
            return Ok(c.fact(
                match field(c.job, "job")? {
                    "cancel" => "canceled",
                    "expire" => "expired",
                    _ => "pending",
                },
                c.target()?,
            ));
        }
        let target = c.target()?;
        check(shared::id(target))?;
        let raw = read(
            c.client
                .get(url(&format!("incoming-transfers/{target}"))?)
                .bearer_auth(c.key),
        )
        .await?;
        let v: V = serde_json::from_slice(&raw).map_err(|_| Error::Invalid)?;
        let credit = serde_json::from_slice::<Incoming>(&raw)
            .map_err(|_| Error::Invalid)?
            .amounts
            .credited;
        check(
            v["id"] == target
                && v["profileId"].as_u64()
                    == Some(c.merchant()?.parse().map_err(|_| Error::Invalid)?)
                && v["state"] == "CREDITED"
                && credit.currency == "USD",
        )?;
        let mut fact = c.fact("paid", target);
        let reference = v["unstructuredReference"].as_str().unwrap_or("").trim();
        fact["reference"] = json!(reference.strip_prefix("/RFB/").unwrap_or(reference));
        fact["amount"] = json!(units(credit.value.get(), 2)?);
        fact["balance"] = json!(v["balanceId"].to_string());
        fact["at"] = v["creditedTime"].clone();
        fact["return_ref"] = v["reconciliationReference"].clone();
        Ok(fact)
    }
    async fn prepare_return(&self, c: &Context<'_>) -> Result<V> {
        let observed;
        let reference = if c.job["receipt"]["manual"] == true {
            let transfer = field(c.job, "transaction")?;
            check(shared::id(transfer))?;
            let raw = read(
                c.client
                    .get(url(&format!("incoming-transfers/{transfer}"))?)
                    .bearer_auth(c.key),
            )
            .await?;
            observed = serde_json::from_slice::<V>(&raw).map_err(|_| Error::Invalid)?;
            let credit = serde_json::from_slice::<Incoming>(&raw)
                .map_err(|_| Error::Invalid)?
                .amounts
                .credited;
            check(
                observed["id"] == transfer
                    && observed["state"] == "CREDITED"
                    && credit.currency == "USD"
                    && units(credit.value.get(), 2)? == field(c.job, "amount")?
                    && observed["profileId"].as_u64() == c.merchant()?.parse::<u64>().ok()
                    && observed["balanceId"].as_u64()
                        == field(&c.ch()["settings"], "balance")?.parse::<u64>().ok(),
            )?;
            field(&observed, "reconciliationReference")?
        } else {
            field(&c.job["receipt"], "return_ref")?
        };
        let id = reference.strip_prefix("TRANSFER-").ok_or(Error::Invalid)?;
        check(id.parse::<u64>().is_ok() && c.job["refund_minor"] == c.job["amount"])?;
        Ok(json!(id))
    }
    async fn refund(&self, c: &Context<'_>) -> Result<V> {
        let id = field(c.job, "refund_external")?;
        check(id.parse::<u64>().is_ok() && c.job["refund_minor"] == c.job["amount"])?;
        if c.job["dispatched"] == false {
            let path = format!(
                "profiles/{}/account-details/payments/{id}/returns",
                c.merchant()?
            );
            read(
                c.client
                    .post(url(&path)?)
                    .bearer_auth(c.key)
                    .header("X-External-Correlation-Id", field(c.job, "refund")?)
                    .json(&json!({})),
            )
            .await?;
        }
        // Acceptance is not debit confirmation. Hold for independent reconciliation.
        Ok(json!({"state":"pending","external_id":id}))
    }
}
