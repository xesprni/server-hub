use super::*;
pub(in crate::payments) struct Stripe;
fn request(c: &Context<'_>, path: &str, write: bool) -> Result<RequestBuilder> {
    let url = remote("https://api.stripe.com/", &format!("v1/{path}"))?;
    let b = if write {
        let job = field(c.job, "job")?;
        let id = field(c.job, if job == "refund" { "refund" } else { "intent" })?;
        c.client
            .post(url)
            .header("Idempotency-Key", format!("{id}-{job}"))
    } else {
        c.client.get(url)
    };
    Ok(b.bearer_auth(c.key).header("Stripe-Account", c.merchant()?))
}
#[async_trait]
impl Gateway for Stripe {
    // A payment-mode Checkout creates a PaymentIntent. Card data stays on Stripe.
    async fn create(&self, c: &Context<'_>) -> Result<V> {
        let j = c.job;
        let reference = field(j, "reference")?;
        let url = format!("{}/payment/{}", c.origin, field(j, "order")?);
        let v = send(request(c, "checkout/sessions", true)?.form(&[
            ("mode", "payment"),
            ("payment_method_types[]", "card"),
            ("line_items[0][quantity]", "1"),
            ("line_items[0][price_data][currency]", "usd"),
            ("line_items[0][price_data][product_data][name]", reference),
            (
                "line_items[0][price_data][unit_amount]",
                field(j, "amount")?,
            ),
            ("client_reference_id", reference),
            ("payment_intent_data[metadata][reference]", reference),
            ("success_url", &url),
            ("cancel_url", &url),
        ]))
        .await?;
        check(
            v["livemode"] == true && field(&v, "url")?.starts_with("https://checkout.stripe.com/"),
        )?;
        Ok(json!({"external_id":field(&v,"id")?,"quote":{"url":v["url"]}}))
    }
    async fn lookup(&self, c: &Context<'_>) -> Result<V> {
        let id = c.target()?;
        check(shared::id(id) && c.job["external_id"] == id)?;
        let path = format!("checkout/sessions/{id}");
        let mut v = send(request(c, &path, false)?).await?;
        if matches!(c.job["job"].as_str(), Some("expire" | "cancel")) && v["status"] == "open" {
            v = send(request(c, &format!("{path}/expire"), true)?).await?;
        }
        check(
            v["id"] == id
                && v["livemode"] == true
                && v["mode"] == "payment"
                && v["currency"] == "usd"
                && v["client_reference_id"] == c.job["reference"]
                && v["amount_total"].as_u64()
                    == Some(
                        field(c.job, "amount")?
                            .parse()
                            .map_err(|_| Error::Invalid)?,
                    ),
        )?;
        if v["status"] == "expired"
            && v["payment_status"] == "unpaid"
            && v["payment_intent"].is_null()
        {
            return Ok(c.fact(
                if c.job["job"] == "cancel" {
                    "canceled"
                } else {
                    "expired"
                },
                id,
            ));
        }
        if v["status"] != "complete" || v["payment_status"] != "paid" {
            return Ok(c.fact("pending", id));
        }
        let pi = field(&v, "payment_intent")?;
        check(pi.starts_with("pi_") && shared::id(pi))?;
        let p = send(request(
            c,
            &format!("payment_intents/{pi}?expand[]=latest_charge"),
            false,
        )?)
        .await?;
        let charge = &p["latest_charge"];
        check(
            p["id"] == pi
                && p["livemode"] == true
                && p["currency"] == "usd"
                && p["status"] == "succeeded"
                && p["metadata"]["reference"] == c.job["reference"]
                && p["amount_received"] == v["amount_total"]
                && charge["paid"] == true
                && charge["refunded"] == false
                && charge["payment_intent"] == pi,
        )?;
        let mut fact = c.fact("paid", pi);
        fact["at"] = json!(
            chrono::DateTime::from_timestamp(charge["created"].as_i64().ok_or(Error::Invalid)?, 0)
                .ok_or(Error::Invalid)?
        );
        Ok(fact)
    }
    async fn refund(&self, c: &Context<'_>) -> Result<V> {
        let pi = field(c.job, "transaction")?;
        let amount = field(c.job, "refund_minor")?;
        let rid = field(c.job, "refund")?;
        check(pi.starts_with("pi_") && shared::id(pi))?;
        let mut result = None;
        if let Some(id) = c.job["refund_external"].as_str() {
            check(shared::id(id))?;
            let v = send(request(c, &format!("refunds/{id}"), false)?).await?;
            check(v["id"] == id)?;
            result = Some(v);
        } else if c.job["dispatched"] == true {
            // Verify the previous attempt first. Never replay beyond the
            // provider's retention window, or against an incomplete list.
            let list = send(
                request(c, "refunds", false)?.query(&[("payment_intent", pi), ("limit", "100")]),
            )
            .await?;
            let rows = list["data"].as_array().ok_or(Error::Invalid)?;
            result = rows
                .iter()
                .find(|v| v["metadata"]["return_id"] == rid)
                .cloned();
            if result.is_none() {
                check(list["has_more"] == false && c.job["replay_safe"] == true)?;
            }
        }
        let v = match result {
            Some(v) => v,
            None => {
                send(request(c, "refunds", true)?.form(&[
                    ("payment_intent", pi),
                    ("amount", amount),
                    ("metadata[return_id]", rid),
                ]))
                .await?
            }
        };
        check(
            v["payment_intent"] == pi
                && v["amount"].as_u64() == Some(amount.parse().map_err(|_| Error::Invalid)?)
                && v["currency"] == "usd",
        )?;
        Ok(
            json!({"state":match v["status"].as_str(){Some("succeeded")=>"succeeded",Some("failed"|"canceled")=>"failed",_=>"pending"},"external_id":field(&v,"id")?}),
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn a_refund_keeps_its_key_across_claims() {
        let client = transport(false).unwrap();
        let id = Uuid::new_v4().to_string();
        for _ in 0..2 {
            let job = json!({"job":"refund","channel":{"merchant":"test"},"refund":id,"lease":Uuid::new_v4()});
            let c = Context {
                client: &client,
                key: "",
                job: &job,
                callback: "",
                origin: "",
            };
            let req = request(&c, "refunds", true).unwrap().build().unwrap();
            assert_eq!(req.headers()["idempotency-key"], format!("{id}-refund"));
        }
    }
}
