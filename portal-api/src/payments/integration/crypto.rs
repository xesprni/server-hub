use super::*;
pub(in crate::payments) struct Crypto;
fn network(value: &str) -> Result<&str> {
    match value {
        "TRC20" => Ok("tron"),
        "ERC20" | "Ethereum" => Ok("eth"),
        "Polygon" => Ok("polygon"),
        "Arbitrum" => Ok("arbitrum"),
        "Bitcoin" => Ok("btc"),
        _ => Err(Error::Invalid),
    }
}
async fn invoke(c: &Context<'_>, path: &str, arg: V) -> Result<V> {
    let url = remote("https://api.cryptomus.com/", &format!("v1/payment{path}"))?;
    let body = arg.to_string();
    let v = send(
        c.client
            .post(url)
            .header("Content-Type", "application/json")
            .header("merchant", c.merchant()?)
            .header("sign", crypto_sign(body.as_bytes(), c.key))
            .body(body),
    )
    .await?;
    check(v["state"] == 0)?;
    Ok(v["result"].clone())
}
fn validate(c: &Context<'_>, v: &V) -> Result<u32> {
    let j = c.job;
    let coin = field(j, "asset")?;
    let chain = field(j, "network")?;
    check(
        v["order_id"] == j["reference"]
            && v["currency"] == "USD"
            && v["payer_currency"] == coin
            && v["network"] == network(chain)?
            && units(field(v, "amount")?, 2)? == field(j, "amount")?,
    )?;
    scale(coin, chain)
}
fn received(v: &V, precision: u32) -> Result<String> {
    let status = field(v, "payment_status")?;
    match v.get("payment_amount") {
        Some(V::Null) | Some(V::String(_))
            if (v["payment_amount"].is_null() || v["payment_amount"] == "")
                && matches!(
                    status,
                    "cancel" | "fail" | "expired" | "new" | "process" | "check" | "confirm_check"
                )
                && v["txid"].is_null()
                && v["from"].is_null() =>
        {
            Ok("0".into())
        }
        _ => units(field(v, "payment_amount")?, precision),
    }
}
fn zero_final(v: &V, atoms: &str) -> bool {
    v["is_final"] == true
        && atoms == "0"
        && v["txid"].is_null()
        && v["from"].is_null()
        && (v["payment_amount_usd"].is_null()
            || v["payment_amount_usd"]
                .as_str()
                .is_some_and(|n| units(n, 8).is_ok_and(|v| v == "0")))
}

#[async_trait]
impl Gateway for Crypto {
    async fn create(&self, c: &Context<'_>) -> Result<V> {
        let j = c.job;
        let callback = format!("{}/webhooks/{}", c.callback, field(c.ch(), "id")?);
        let v = invoke(
            c,
            "",
            json!({"order_id":j["reference"],"amount":money(field(j,"amount")?)?,
 "currency":"USD","to_currency":j["asset"],"network":network(field(j,"network")?)?,
 "lifetime":900,"is_payment_multiple":false,"accuracy_payment_percent":0,"url_callback":callback}),
        )
        .await?;
        let precision = validate(c, &v)?;
        let expiry = v["expired_at"].as_i64().ok_or(Error::Invalid)?;
        check((shared::now() - 1800..=shared::now() + 1020).contains(&expiry))?;
        let atoms = units(field(&v, "payer_amount")?, precision)?;
        let address = field(&v, "address")?;
        let uri = field(&v, "url")?;
        check(
            uri.starts_with("https://pay.cryptomus.com/") && atoms != "0" && shared::id(address),
        )?;
        Ok(
            json!({"external_id":field(&v,"uuid")?,"expired_at":expiry,"quote":{"atoms":atoms,"decimals":precision,
 "rate":{"minor":j["amount"],"atoms":atoms},"address":address,"uri":uri}}),
        )
    }
    async fn lookup(&self, c: &Context<'_>) -> Result<V> {
        let uuid = c.target()?;
        let v = invoke(c, "/info", json!({"uuid":uuid})).await?;
        let precision = validate(c, &v)?;
        check(v["uuid"] == uuid && c.job["external_id"] == uuid)?;
        let atoms = received(&v, precision)?;
        let state = match field(&v, "payment_status")? {
            "paid" if v["is_final"] == true && atoms != "0" => "paid",
            "cancel" | "fail" | "expired" if zero_final(&v, &atoms) => {
                if c.job["job"] == "cancel" {
                    "canceled"
                } else {
                    "expired"
                }
            }
            "check" | "confirm_check" => "confirming",
            "process" | "new" => "pending",
            _ => "review",
        };
        let tx = if state == "paid" {
            field(&v, "txid")?
        } else {
            uuid
        };
        let mut fact = c.fact(state, tx);
        fact["return_ref"] = v["from"].clone();
        fact["at"] = v["updated_at"].clone();
        fact["address"] = v["address"].clone();
        fact["atoms"] = json!(atoms);
        fact["asset"] = v["payer_currency"].clone();
        fact["network"] = c.job["network"].clone();
        fact["final"] = v["is_final"].clone();
        Ok(fact)
    }
    async fn prepare_return(&self, c: &Context<'_>) -> Result<V> {
        // A failed read has not dispatched money. It can safely be retried.
        // Record the dispatch permit only after checking the original payer.
        let result = inspect_return(c).await?;
        if result["state"] == "ready" {
            Ok(result["external_id"].clone())
        } else {
            Ok(result)
        }
    }
    async fn refund(&self, c: &Context<'_>) -> Result<V> {
        if c.job["dispatched"] != false {
            return inspect_return(c).await;
        }
        let id = field(c.job, "external_id")?;
        check(c.job["refund_external"] == id)?;
        let address = field(&c.job["receipt"], "return_ref")?;
        invoke(
            c,
            "/refund",
            json!({"uuid":id,"address":address,"is_subtract":true}),
        )
        .await?;
        Ok(json!({"state":"pending","external_id":id}))
    }
}
async fn inspect_return(c: &Context<'_>) -> Result<V> {
    let id = field(c.job, "external_id")?;
    check(c.job["refund_minor"] == c.job["amount"])?;
    let details = invoke(c, "/info", json!({"uuid":id})).await?;
    validate(c, &details)?;
    check(details["uuid"] == id && details["txid"] == c.job["transaction"])?;
    let state = match field(&details, "payment_status")? {
        "refund_paid" => "succeeded",
        "refund_process" => "pending",
        "refund_fail" => "failed",
        "paid" if c.job["dispatched"] == false => {
            let address = field(&c.job["receipt"], "return_ref")?;
            check(shared::id(address) && details["from"] == address)?;
            "ready"
        }
        "paid" => "pending",
        _ => "review",
    };
    Ok(json!({"state":state,"external_id":id}))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn unpaid_invoice_requires_a_final_empty_payment() {
        for status in ["cancel", "fail", "expired"] {
            let mut v = json!({"payment_status":status,"payment_amount":null,"is_final":true});
            assert!(zero_final(&v, &received(&v, 6).unwrap()));
            v["txid"] = json!("recorded");
            assert!(received(&v, 6).is_err());
            v["payment_amount"] = json!("0.001");
            assert!(!zero_final(&v, &received(&v, 6).unwrap()));
        }
        for v in [
            json!({"payment_status":"paid","payment_amount":null}),
            json!({"payment_status":"cancel"}),
        ] {
            assert!(received(&v, 6).is_err());
        }
    }
}
