use crate::domain::*;
use serde::Deserialize;
use std::sync::LazyLock;
#[derive(Deserialize)]
struct Package {
    tag: String,
    aliases: Vec<String>,
    fallback: Vec<String>,
}
static PACKS: LazyLock<Vec<Package>> = LazyLock::new(|| {
    serde_json::from_str(include_str!(concat!(env!("OUT_DIR"), "/languages.json")))
        .expect("language metadata")
});
pub(crate) fn supported(lang: &str) -> bool {
    PACKS.iter().any(|m| m.tag == lang)
}
pub(crate) fn resolve(locale: &str, content: &V) -> Result<(String, V)> {
    let package = PACKS
        .iter()
        .find(|m| {
            m.tag.eq_ignore_ascii_case(locale)
                || m.aliases.iter().any(|a| a.eq_ignore_ascii_case(locale))
        })
        .or_else(|| PACKS.iter().find(|m| m.tag == "en"))
        .ok_or(Error::Unavailable)?;
    std::iter::once(&package.tag)
        .chain(&package.fallback)
        .find_map(|t| {
            let v = &content[t];
            (!v.is_null() && v.as_str() != Some("")).then(|| (t.clone(), v.clone()))
        })
        .ok_or(Error::Unavailable)
}
pub(crate) fn code(error: Error) -> (&'static str, u16) {
    match error {
        Error::Missing => ("NOT_FOUND", 404),
        Error::Invalid => ("INVALID_INPUT", 400),
        Error::Unavailable => ("UNAVAILABLE", 503),
        Error::Denied => ("FORBIDDEN", 403),
        Error::Expired => ("INVALID_CODE", 422),
        Error::Rate => ("TOO_MANY", 429),
        Error::Login => ("LOGIN_FAILED", 401),
        Error::Factor => ("MFA_REQUIRED", 401),
        Error::Conflict => ("STALE", 409),
        Error::Password => ("PASSWORD_POLICY", 422),
        Error::Unauthorized => ("SESSION_EXPIRED", 401),
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn falls_back_as_a_group() {
        let content = json!({"zh-CN":{"title":"甲"},"en":{"title":"A","details":"text"}});
        let (locale, fields) = resolve("zh-HK", &content).unwrap();
        assert_eq!(locale, "zh-CN");
        assert!(fields["details"].is_null());
        assert_eq!(resolve("fr", &content).unwrap().0, "en");
    }
}
