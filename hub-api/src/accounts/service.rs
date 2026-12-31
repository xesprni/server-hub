use super::*;
pub(super) async fn manage(tx: &Tx, a: &Actor, op: &str, v: &V, digest: &str) -> Result<V> {
    match op {
        "me" => {
            return Ok(
                json!({"name":a.name,"permissions":a.perms,"groups":a.groups,"menus":a.menus,"scope":a.scope,"commerce":crate::config::commerce_enabled(),"display":a.can("admin")&&crate::config::display_enabled()}),
            );
        }
        "login" => {
            let s = token();
            tx.session(
                a.name.clone(),
                hash(&s),
                now() + setting("SESSION_SECONDS", 3600),
            )
            .await?;
            return Ok(json!({"session":s}));
        }
        "logout" => {
            tx.logout(digest).await?;
            tx.invalidate("session", digest).await?;
            return Ok(json!({}));
        }
        "audit" => {
            a.require("audit")?;
            return tx
                .audit_list(v["before"].as_i64().unwrap_or(i64::MAX))
                .await;
        }
        _ => a.require("admin")?,
    }
    match op {
        "roles" => tx.roles(after(v)).await,
        "grants" => tx.accounts(after(v)).await,
        "role" => {
            let role = key(v, "name")?;
            ensure(role != "root", DENY)?;
            let menus = if v.get("menus").is_some() {
                names(v, "menus")?
            } else {
                vec![]
            };
            tx.save_role(role, names(v, "permissions")?, names(v, "groups")?, menus)
                .await?;
            tx.invalidate("role", role).await?;
            Ok(json!({"ok":true}))
        }
        "grant" => {
            let name = key(v, "name")?;
            ensure(name != "admin", DENY)?;
            let s = token();
            let scope = v["scope"].as_str().unwrap_or("");
            ensure(
                scope.is_empty() || scope.split_once('/').is_some_and(|(s, e)| id(s) && id(e)),
                BAD,
            )?;
            tx.save_account(
                name,
                key(v, "role")?,
                hash(&s),
                v["enabled"].as_bool().unwrap_or(true),
                scope,
            )
            .await?;
            tx.revoke_sessions(name).await?;
            tx.invalidate("actor", name).await?;
            Ok(json!({"key":s}))
        }
        _ => Err(MISSING),
    }
}
