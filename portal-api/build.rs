fn main() {
    println!("cargo:rerun-if-changed=migrations");
    println!("cargo:rerun-if-changed=../portal/locales");
    let mut packages = Vec::new();
    for entry in std::fs::read_dir("../portal/locales").unwrap() {
        let path = entry.unwrap().path().join("meta.json");
        if path.is_file() {
            packages.push(std::fs::read_to_string(path).unwrap())
        }
    }
    packages.sort();
    let dest =
        std::path::PathBuf::from(std::env::var_os("OUT_DIR").unwrap()).join("languages.json");
    std::fs::write(dest, format!("[{}]", packages.join(","))).unwrap();
}
