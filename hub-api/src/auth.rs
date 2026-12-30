use axum::http::HeaderMap;
use hub_api::*;

#[derive(Clone)]
pub struct Actor {
    pub name: String,
    pub perms: Vec<String>,
    pub groups: Vec<String>,
    pub menus: Vec<String>,
    pub scope: String,
}
impl Actor {
    pub fn can(&self, p: &str) -> bool {
        self.perms.iter().any(|s| s == "admin" || s == p)
    }
    pub fn require(&self, p: &str) -> Result<()> {
        ensure(self.can(p), DENY)
    }
    pub fn group(&self, g: &str) -> Result<()> {
        ensure(
            self.can("admin") || self.groups.iter().any(|s| s == g),
            DENY,
        )
    }
    pub fn scoped(&self, s: &str) -> Result<()> {
        ensure(self.scope.is_empty() || self.scope == s, DENY)
    }
}
pub async fn load(db: Db<'_>, name: &str) -> Result<Actor> {
    let r = sqlx::query(
        "select p.name,p.scope,r.permissions,r.groups,r.menus from principals p join roles r on
             p.role=r.name where p.name=$1 and p.enabled for share",
    )
    .bind(name)
    .fetch_optional(db)
    .await?
    .ok_or(AUTH)?;
    Ok(Actor {
        name: r.get(0),
        scope: r.get(1),
        perms: r.get(2),
        groups: r.get(3),
        menus: r.get(4),
    })
}
pub async fn identify(db: Db<'_>, h: &HeaderMap) -> Result<Actor> {
    let name:String=sqlx::query_scalar("select name from principals where secret=$1 union select actor from sessions where token=$1
             and expires>$2")
.bind(hash(bearer(h)?))
.bind(now()).fetch_optional(&mut *db).await?.ok_or(AUTH)?;
    load(db, &name).await
}
pub async fn admin(db: Db<'_>, a: &Actor, op: &str, v: &V, secret: &str) -> Result<V> {
    match op {
        "me" => {
            return Ok(
                json!({"name":a.name,"permissions":a.perms,"groups":a.groups,"menus":a.menus,"scope":a.scope}),
            );
        }
        "login" => {
            ensure(
                sqlx::query("select 1 from principals where name=$1 and secret=$2")
                    .bind(&a.name)
                    .bind(hash(secret))
                    .fetch_optional(&mut *db)
                    .await?
                    .is_some(),
                AUTH,
            )?;
            let s = token();
            sqlx::query("insert into sessions values ($1,$2,$3)")
                .bind(hash(&s))
                .bind(&a.name)
                .bind(now() + setting("SESSION_SECONDS", 3600))
                .execute(db)
                .await?;
            return Ok(json!({"session":s}));
        }
        "logout" => {
            sqlx::query("delete from sessions where token=$1")
                .bind(hash(secret))
                .execute(db)
                .await?;
            return Ok(json!({}));
        }
        "audit" => {
            a.require("audit")?;
            return rows(
                sqlx::query(
                    "select to_jsonb(a) from audit a where id<$1 order by id desc limit 100",
                )
                .bind(v["before"].as_i64().unwrap_or(i64::MAX)),
                db,
            )
            .await;
        }
        _ => a.require("admin")?,
    }
    match op {
        "roles" => {
            return rows(
                sqlx::query("select to_jsonb(r) from roles r order by name limit 500"),
                db,
            )
            .await;
        }
        "grants" => {
            return rows(
                sqlx::query(
                    "select to_jsonb(p)-'secret' from principals p order by name limit 500",
                ),
                db,
            )
            .await;
        }
        "role" => {
            let name = key(v, "name")?;
            ensure(name != "root", DENY)?;
            sqlx::query("insert into roles(name,permissions,groups,menus) values($1,$2,$3,$4) on conflict(name) do update set permissions=$2,groups=$3,menus=$4")
.bind(name)
.bind(names(v,"permissions")?)
.bind(names(v,"groups")?).bind(if v.get("menus").is_some(){names(v,"menus")?}else{vec![]}).execute(db).await?;
        }
        "grant" => {
            let name = key(v, "name")?;
            ensure(name != "admin", DENY)?;
            let s = token();
            sqlx::query(
                "insert into principals(name,role,secret,enabled,scope) values($1,$2,$3,$4,$5) on
             conflict(name) do update set role=$2,secret=$3,enabled=$4,scope=$5",
            )
            .bind(name)
            .bind(key(v, "role")?)
            .bind(hash(&s))
            .bind(v["enabled"].as_bool().unwrap_or(true))
            .bind(v["scope"].as_str().unwrap_or(""))
            .execute(&mut *db)
            .await?;
            sqlx::query("delete from sessions where actor=$1")
                .bind(name)
                .execute(db)
                .await?;
            return Ok(json!({"key":s}));
        }
        _ => return Err(MISSING),
    }
    Ok(json!({"ok":true}))
}
