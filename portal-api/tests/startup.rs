use std::process::{Command, Stdio};

fn refuses(origin: &str, bind: &str, delivery: bool) {
    let mut command = Command::new(env!("CARGO_BIN_EXE_portal-api"));
    command
        .env_clear()
        .env("DATABASE_URL", "invalid")
        .env(
            "PORTAL_KEY",
            format!(
                "{}{}",
                uuid::Uuid::new_v4().simple(),
                uuid::Uuid::new_v4().simple()
            ),
        )
        .env("BIND", bind)
        .env("PORTAL_ORIGIN", origin)
        .stdout(Stdio::null());
    if delivery {
        command.env("PORTAL_MAILBOX", std::env::temp_dir());
    }
    let output = command.output().unwrap();
    assert!(!output.status.success());
    let reason = String::from_utf8_lossy(&output.stderr);
    assert!(
        reason.contains("invalid portal origin") || reason.contains("local delivery forbidden")
    );
}
#[test]
fn production_cannot_enable_local_receipts() {
    refuses("https://portal.example.invalid", "127.0.0.1:0", true);
    refuses("http://127.0.0.1:9000", "0.0.0.0:0", true);
    refuses("http://example.invalid", "127.0.0.1:0", false);
    if !cfg!(all(feature = "local-mailbox", debug_assertions)) {
        refuses("http://127.0.0.1:9000", "127.0.0.1:0", true);
    }
}

#[test]
fn sandbox_requires_all_local_guards() {
    for mode in ["", "settle", "hook"] {
        for (environment, bind) in [
            ("production", "127.0.0.1:0"),
            ("development", "0.0.0.0:0"),
            ("development", "127.0.0.1:0"),
        ] {
            let permitted = cfg!(all(feature = "sandbox", debug_assertions))
                && bind.starts_with("127.")
                && environment == "development";
            let mut cmd = Command::new(env!("CARGO_BIN_EXE_portal-api"));
            if !mode.is_empty() {
                cmd.arg(mode);
            }
            let out = cmd
                .env_clear()
                .env("DATABASE_URL", "invalid")
                .env("BIND", bind)
                .env("PORTAL_ORIGIN", "https://example.invalid")
                .env(
                    "PORTAL_KEY",
                    format!(
                        "{}{}",
                        uuid::Uuid::new_v4().simple(),
                        uuid::Uuid::new_v4().simple()
                    ),
                )
                .env("APP_ENV", environment)
                .env("P2_SANDBOX", "1")
                .output()
                .unwrap();
            assert!(!out.status.success());
            if !permitted {
                assert!(String::from_utf8_lossy(&out.stderr).contains("local sandbox forbidden"));
            }
        }
    }
}
