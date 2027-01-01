fn main() {
    // The macro tracks individual files. Also rebuild when a new version appears.
    for directory in ["../hub-api/migrations", "../portal-api/migrations"] {
        println!("cargo:rerun-if-changed={directory}");
    }
}
