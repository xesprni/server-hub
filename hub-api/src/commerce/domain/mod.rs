use crate::domain::*;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};
use unicode_normalization::is_nfc;

pub(super) fn plain(s: &str, len: usize) -> Result<()> {
    let unsafe_text = s.chars().any(|c| {
        c.is_control()
            || matches!(c,
                '<' | '>' | '{' | '}' | '\u{200b}'..='\u{200f}' |
                '\u{2028}'..='\u{202e}' | '\u{2060}'..='\u{206f}' | '\u{feff}'
            )
    });
    ensure(
        !s.trim().is_empty() && s.chars().count() <= len && is_nfc(s) && !unsafe_text,
        BAD,
    )
}
fn language(tag: &str) -> bool {
    !tag.is_empty()
        && tag.len() <= 24
        && tag
            .split('-')
            .all(|s| !s.is_empty() && s.bytes().all(|b| b.is_ascii_alphanumeric()))
}
#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Brand {
    name: String,
    slogans: BTreeMap<String, String>,
    logo: String,
    mail: String,
    receipt: String,
    prefix: String,
}
impl Brand {
    pub(super) fn validate(&self) -> Result<()> {
        plain(&self.name, 40)?;
        for v in [&self.mail, &self.receipt, &self.prefix] {
            if !v.is_empty() {
                plain(v, 60)?
            }
        }
        ensure(!self.prefix.contains(['/', '\\']), BAD)?;
        ensure(
            self.slogans.contains_key("en") && self.slogans.contains_key("zh-CN"),
            BAD,
        )?;
        for (tag, line) in &self.slogans {
            ensure(language(tag), BAD)?;
            plain(line, 96)?;
        }
        // SVG path data only. This is never markup, an external URL or a template.
        ensure(
            self.logo.starts_with('M')
                && self.logo.len() <= 1024
                && self
                    .logo
                    .bytes()
                    .all(|b| b.is_ascii_digit() || b"MmLlHhVvCcSsQqTtAaZz., -".contains(&b)),
            BAD,
        )
    }
}
#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Copy {
    title: String,
    description: String,
}
#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Price {
    pub months: i32,
    pub minor: String,
}
impl Price {
    pub(super) fn cents(&self) -> Result<i64> {
        ensure(
            self.minor.bytes().all(|b| b.is_ascii_digit()) && !self.minor.starts_with('0'),
            BAD,
        )?;
        self.minor
            .parse()
            .ok()
            .filter(|n| (1..=99_999_999_999).contains(n))
            .ok_or(BAD)
    }
}
#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Product {
    pub slug: String,
    translations: BTreeMap<String, Copy>,
    pub scene: String,
    pub position: i32,
    pub featured: bool,
    pub quota_gb: i32,
    pub period_days: i32,
    pub mbps: i32,
    pub devices: i32,
    pub regions: String,
    pub clients: String,
    pub group_code: String,
    pub routing_id: Option<i64>,
    pub prices: Vec<Price>,
}
impl Product {
    pub(super) fn translations(&self) -> V {
        json!(self.translations)
    }
    pub(super) fn validate(&self) -> Result<()> {
        ensure(
            (2..=64).contains(&self.slug.len())
                && self.slug.as_bytes()[0].is_ascii_lowercase()
                && self
                    .slug
                    .bytes()
                    .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
                && !self
                    .slug
                    .strip_prefix('v')
                    .is_some_and(|s| s.bytes().all(|b| b.is_ascii_digit())),
            BAD,
        )?;
        ensure(
            self.translations.contains_key("zh-CN") && self.translations.contains_key("en"),
            BAD,
        )?;
        for (tag, copy) in &self.translations {
            ensure(language(tag), BAD)?;
            plain(&copy.title, 64)?;
            plain(&copy.description, 350)?;
        }
        ensure(
            matches!(self.scene.as_str(), "daily" | "direct" | "dev" | "team")
                && self.position >= 0
                && (1..=1_000_000).contains(&self.quota_gb)
                && (1..=365).contains(&self.period_days)
                && (1..=1_000_000).contains(&self.mbps)
                && (1..=10_000).contains(&self.devices)
                && id(&self.group_code),
            BAD,
        )?;
        plain(&self.clients, 128)?;
        plain(&self.regions, 128)?;
        let mut cycles = BTreeSet::new();
        ensure(!self.prices.is_empty(), BAD)?;
        for price in &self.prices {
            ensure(
                matches!(price.months, 1 | 3 | 6 | 12) && cycles.insert(price.months),
                BAD,
            )?;
            price.cents()?;
        }
        Ok(())
    }
}
pub(super) struct Existing {
    pub group: String,
    pub plan: uuid::Uuid,
    pub revision: i64,
    pub listed: bool,
    pub routing: Option<i64>,
    pub route_revision: Option<i64>,
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn reject_non_minor_prices() {
        for s in ["-1", "0", "100000000000", "0.1", "1e2", "1.00", "+7"] {
            assert_eq!(
                Price {
                    months: 1,
                    minor: s.into()
                }
                .cents(),
                Err(BAD)
            )
        }
    }
}
