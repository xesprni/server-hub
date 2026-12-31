pub(super) struct Site {
    pub revision: i64,
    pub name: String,
    pub slogans: serde_json::Value,
    pub logo: String,
    pub sender: String,
    pub prefix: String,
}
