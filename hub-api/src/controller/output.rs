//! Final guard for extensible JSON (agent metadata, routing rules and incident details).
//! One-time credentials can only be emitted by the matching issuance action.
//! Subscription downloads and node protocol frames have separate presenters.
use crate::domain::V;
pub(super) fn admin(issued: Option<&str>, mut value: V) -> V {
    sanitize(&mut value, issued);
    value
}
fn sanitize(value: &mut V, issued: Option<&str>) {
    match value {
        V::Array(list) => {
            for row in list {
                sanitize(row, None)
            }
        }
        V::Object(map) => {
            map.retain(|k, _| {
                if Some(k.as_str()) == issued {
                    return true;
                }
                let key = k.to_ascii_lowercase().replace(['-', '_'], "");
                !matches!(
                    key.as_str(),
                    "authorization"
                        | "secret"
                        | "token"
                        | "credential"
                        | "password"
                        | "accesstoken"
                        | "privatekey"
                        | "apikey"
                        | "enrollment"
                        | "session"
                        | "key"
                        | "link"
                )
            });
            for v in map.values_mut() {
                sanitize(v, None)
            }
        }
        _ => (),
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn allow_only_root_issuance() {
        let input = json!({"key":"once","nested":[{"token":"x","key":"x","api_key":"x","id":1}]});
        assert_eq!(
            admin(Some("key"), input.clone()),
            json!({"key":"once","nested":[{"id":1}]})
        );
        assert_eq!(admin(None, input), json!({"nested":[{"id":1}]}));
    }
}
