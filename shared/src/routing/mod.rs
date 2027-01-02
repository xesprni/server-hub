mod groups;
pub mod legacy;
pub mod plan;
pub mod registry;
// Editable composition inputs. No network, generated rule sets or database IDs.
use serde::Deserialize;
use std::sync::LazyLock;

pub static CATALOG: LazyLock<Recipes> = LazyLock::new(|| {
    serde_json::from_str(include_str!(concat!(
        env!("OUT_DIR"),
        "/routing-catalog.json"
    )))
    .expect("invalid routing catalog")
});

pub const RECIPES: &str = include_str!("recipes.json");
pub static LIBRARY: LazyLock<Recipes> =
    LazyLock::new(|| serde_json::from_str(RECIPES).expect("invalid embedded routing recipes"));

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Service {
    pub key: String,
    #[serde(default)]
    pub base: String,
    #[serde(default)]
    pub suffixes: Vec<String>,
    #[serde(default)]
    pub append: Vec<String>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Collection {
    pub key: String,
    pub members: Vec<String>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Recipes {
    groups: Vec<String>,
    pub services: Vec<Service>,
    pub collections: Vec<Collection>,
    pub routing: Vec<String>,
}
impl Recipes {
    pub fn is_group(&self, key: &str) -> bool {
        key.starts_with("category-")
            || self.groups.iter().any(|n| n == key)
            || self.collections.iter().any(|c| c.key == key)
    }
    pub fn path(&self, key: &str) -> String {
        let kind = if self.is_group(key) {
            "groups"
        } else {
            "services"
        };
        format!("local/{kind}/{key}")
    }
}
