use super::field;
use crate::domain::*;
use data_encoding::{BASE64, HEXLOWER};
use md5::{Digest, Md5};
use ring::{hmac, signature};
use subtle::ConstantTimeEq;

pub(in crate::payments) fn crypto_sign(body: &[u8], key: &str) -> String {
    let mut hash = Md5::new();
    hash.update(BASE64.encode(body));
    hash.update(key);
    format!("{:x}", hash.finalize())
}
pub(in crate::payments) fn stripe_sign(raw: &[u8], time: i64, key: &str) -> String {
    let key = hmac::Key::new(hmac::HMAC_SHA256, key.as_bytes());
    let mut ctx = hmac::Context::with_key(&key);
    ctx.update(format!("{time}.").as_bytes());
    ctx.update(raw);
    HEXLOWER.encode(ctx.sign().as_ref())
}
fn check_stripe(raw: &[u8], value: &str, key: &str) -> Result<()> {
    let pairs: Vec<_> = value
        .split(',')
        .filter_map(|p| p.trim().split_once('='))
        .collect();
    let mut times = pairs.iter().filter(|p| p.0 == "t");
    let time: i64 = times
        .next()
        .and_then(|p| p.1.parse().ok())
        .ok_or(Error::Denied)?;
    if times.next().is_some() || time.abs_diff(shared::now()) > 300 {
        return Err(Error::Denied);
    }
    let expected = stripe_sign(raw, time, key);
    if pairs
        .iter()
        .any(|(k, v)| *k == "v1" && bool::from(expected.as_bytes().ct_eq(v.as_bytes())))
    {
        Ok(())
    } else {
        Err(Error::Denied)
    }
}
fn object(raw: &[u8]) -> Result<V> {
    serde_json::from_slice(raw).map_err(|_| Error::Denied)
}
fn crypto(raw: &[u8], key: &str) -> Result<V> {
    // The gateway appends sign last. Preserve the original object order and numeric spelling.
    let s = std::str::from_utf8(raw).map_err(|_| Error::Denied)?.trim();
    let (payload, suffix) = s.rsplit_once(",\"sign\":\"").ok_or(Error::Denied)?;
    let sign = suffix.strip_suffix("\"}").ok_or(Error::Denied)?;
    let body = format!("{payload}}}")
        .replace("\\/", "/")
        .replace('/', "\\/");
    if !bool::from(
        crypto_sign(body.as_bytes(), key)
            .as_bytes()
            .ct_eq(sign.as_bytes()),
    ) {
        return Err(Error::Denied);
    }
    object(body.as_bytes())
}
pub(in crate::payments) fn verify(
    raw: &[u8],
    channel: &V,
    key: &str,
    sig: &str,
    delivery: &str,
) -> Result<(String, String)> {
    let (event, lookup) = match field(channel, "kind")? {
        "stripe" => {
            check_stripe(raw, sig, key)?;
            let v = object(raw)?;
            if v["livemode"] != (channel["environment"] == "live")
                || v["account"] != channel["merchant"]
                || !field(&v, "type")?.starts_with("checkout.session.")
            {
                return Err(Error::Denied);
            }
            (
                field(&v, "id")?.to_owned(),
                field(&v["data"]["object"], "id")?.to_owned(),
            )
        }
        "wise" => {
            let pk = BASE64.decode(key.as_bytes()).map_err(|_| Error::Denied)?;
            let mac = BASE64.decode(sig.as_bytes()).map_err(|_| Error::Denied)?;
            signature::UnparsedPublicKey::new(&signature::RSA_PKCS1_2048_8192_SHA256, pk)
                .verify(raw, &mac)
                .map_err(|_| Error::Denied)?;
            let v = object(raw)?;
            if v["event_type"] != "incoming-transfer#credited" {
                return Err(Error::Denied);
            }
            (
                delivery.to_owned(),
                field(&v["data"], "incoming_transfer_id")?.to_owned(),
            )
        }
        "crypto" => {
            let v = crypto(raw, key)?;
            (shared::hash(raw), field(&v, "uuid")?.to_owned())
        }
        _ => return Err(Error::Denied),
    };
    if !shared::id(&lookup) || !shared::id(&event) {
        return Err(Error::Denied);
    }
    Ok((event, lookup))
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn time_bytes_and_multiple_signatures() {
        let t = shared::now();
        let key = Uuid::new_v4().to_string();
        let sig = format!("t={t},v1=other,v1={}", stripe_sign(b"{}", t, &key));
        assert!(check_stripe(b"{}", &sig, &key).is_ok());
        assert!(check_stripe(b"{ }", &sig, &key).is_err());
        let old = t - 301;
        assert!(
            check_stripe(
                b"{}",
                &format!("t={old},v1={}", stripe_sign(b"{}", old, &key)),
                &key
            )
            .is_err()
        );
    }
}
