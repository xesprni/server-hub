mod repository;
mod routes;
pub(crate) use routes::routes;
pub(crate) fn tables() -> Vec<&'static str> {
    repository::tables()
}
use crate::{domain::*, service::Portal};
use chrono::{DateTime, Datelike};

async fn list(api: &Portal, c: Client, raw: &str) -> Result<V> {
    let tx = api.tx().await?;
    // PostgreSQL casts the cursor before its proof check. Authenticate first
    // in the same transaction, retaining the normal passive-read semantics.
    repository::authorize_list(&tx, &c).await?;
    let args = list_args(raw)?;
    let data = repository::call(&tx, &c, "list", args).await?;
    tx.commit().await?;
    Ok(data)
}

fn list_args(raw: &str) -> Result<V> {
    let mut args = json!({});
    for (key, value) in url::form_urlencoded::parse(raw.as_bytes()) {
        if matches!(key.as_ref(), "direction" | "stamp" | "anchor")
            && args.get(key.as_ref()).is_some()
        {
            return Err(Error::Invalid);
        }
        match key.as_ref() {
            "direction" if !matches!(value.as_ref(), "older" | "newer") => {
                return Err(Error::Invalid);
            }
            "stamp" => {
                let t = DateTime::parse_from_rfc3339(&value).map_err(|_| Error::Invalid)?;
                // PostgreSQL accepts numeric zone offsets strictly below 16 hours.
                if !(1..=9999).contains(&t.year())
                    || t.offset().local_minus_utc().unsigned_abs() >= 16 * 3600
                    || t.timestamp_subsec_nanos() >= 1_000_000_000
                {
                    return Err(Error::Invalid);
                }
            }
            "anchor" => {
                Uuid::parse_str(&value).map_err(|_| Error::Invalid)?;
            }
            _ => {}
        }
        args[key.as_ref()] = json!(value);
    }
    if args.get("stamp").is_some() != args.get("anchor").is_some() {
        return Err(Error::Invalid);
    }
    Ok(args)
}

async fn handle(api: &Portal, c: Client, op: &str, args: V) -> Result<V> {
    let tx = api.tx().await?;
    let data = repository::call(&tx, &c, op, args).await?;
    tx.commit().await?;
    Ok(data)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cursor_preserves_fractional_seconds_and_offsets() {
        let raw = format!(
            "anchor={}&stamp=2024-02-29T09:45:30.123456%2B08:00",
            Uuid::new_v4()
        );
        assert_eq!(
            list_args(&raw).unwrap()["stamp"],
            "2024-02-29T09:45:30.123456+08:00"
        );
        for direction in ["older", "newer"] {
            assert_eq!(
                list_args(&format!("{raw}&direction={direction}")).unwrap()["direction"],
                direction
            );
        }
        assert_eq!(list_args("offset=20").unwrap(), json!({"offset":"20"}));
    }

    #[test]
    fn ambiguous_directions_and_invalid_dates_are_not_cursors() {
        for arg in [
            "direction=",
            "direction",
            "direction=OldER",
            "direction=newer+",
            "direction=older&direction=newer",
            "stamp=bad",
            "anchor=bad",
        ] {
            assert_eq!(list_args(arg), Err(Error::Invalid));
        }
        for stamp in [
            "infinity",
            "0000-01-01T00:00:00Z",
            "2025-02-29T00:00:00Z",
            "2026-04-01T24:00:00Z",
            "2026-01-01T00:00:00",
            "2026-01-01T12:00:60Z",
        ] {
            assert_eq!(
                list_args(&format!("anchor={}&stamp={stamp}", Uuid::new_v4())),
                Err(Error::Invalid)
            );
        }
    }
}
