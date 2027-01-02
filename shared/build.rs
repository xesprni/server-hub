//! Both services can run the first migration. Bootstrap needs only the
//! catalog names, classification and inline IP exceptions. Service splits,
//! domain additions and nested recipe edges belong to the Hub compiler.
use std::{env, fs, path::PathBuf};
fn main() {
    if env::var_os("CARGO_FEATURE_ROUTING").is_none() {
        return;
    }
    let source = "src/routing/recipes.json";
    println!("cargo:rerun-if-changed={source}");
    let mut catalog: serde_json::Value =
        serde_json::from_slice(&fs::read(source).unwrap()).unwrap();
    for item in catalog["services"].as_array_mut().unwrap() {
        let service = item.as_object_mut().unwrap();
        service.retain(|k, _| matches!(k.as_str(), "key" | "append"));
        if let Some(extra) = service.get_mut("append") {
            extra
                .as_array_mut()
                .unwrap()
                .retain(|x| x.as_str().unwrap().starts_with("IP-"));
        }
    }
    for item in catalog["collections"].as_array_mut().unwrap() {
        item["members"] = serde_json::json!([]);
    }
    let target = PathBuf::from(env::var_os("OUT_DIR").unwrap()).join("routing-catalog.json");
    fs::write(target, serde_json::to_vec(&catalog).unwrap()).unwrap();
}
