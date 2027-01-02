use super::*;
#[test]
fn no_policy_injection() {
    for value in [
        "example.net\n[Script]",
        "x.com,DIRECT",
        "http://host",
        "127.0.0.1",
        "bad.local",
    ] {
        let rule = Custom {
            id: "r1".into(),
            kind: "DOMAIN".into(),
            value: value.into(),
            target: "DIRECT".into(),
            enabled: true,
        };
        assert!(rule.validate().is_err());
    }
}
