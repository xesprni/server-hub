use crate::{
    auth::{self, Actor},
    release,
};
use axum::{Json, extract::State, http::HeaderMap};
use hub_api::*;
const HOSTS: &str = "select to_jsonb(h)-'secret'-'monitor'-'enrollment' ||
             jsonb_build_object('online',coalesce(seen>$4,false),'registered',secret is not null) from
             hosts h where ($1 or grp=any($2)) and ($3='' or id=$3) order by id limit 500";
pub async fn check(db: Db<'_>, a: &Actor, host: &str, cap: &str) -> Result<PgRow> {
    a.require(cap)?;
    let r = sqlx::query("select * from hosts where id=$1 for share")
        .bind(host)
        .fetch_one(db)
        .await?;
    a.group(r.get("grp"))?;
    if !matches!(cap, "hosts" | "admin" | "adopt" | "rules") {
        ensure(
            !r.get::<bool, _>("revoked")
                && r.get::<Vec<String>, _>("policy").iter().any(|x| x == cap)
                && r.get::<Vec<String>, _>("caps").iter().any(|x| x == cap),
            DENY,
        )?
    }
    Ok(r)
}
pub async fn managed(db: Db<'_>, host: &str, service: &str) -> Result<PgRow> {
    let r = sqlx::query("select * from instances where host=$1 and id=$2 for share")
        .bind(host)
        .bind(service)
        .fetch_one(db)
        .await?;
    ensure(r.get("adopted"), DENY)?;
    Ok(r)
}
pub async fn manage(db: Db<'_>, a: &Actor, op: &str, v: &V) -> Result<V> {
    match op {
        "groups" => {
            a.require("hosts")?;
            return rows(sqlx::query("select jsonb_build_object('group',grp,'hosts',count(*)) from hosts where $1 or grp=any($2) group by grp order by grp").bind(a.can("admin")).bind(&a.groups),db).await;
        }
        "enroll" => {
            a.require("admin")?;
            let s = token();
            sqlx::query("insert into hosts(id,grp,enrollment,expires) values($1,$2,$3,$4) on conflict(id) do update
             set enrollment=$3,expires=$4 where hosts.revoked or hosts.secret is null returning id")
.bind(key(v,"host")?)
.bind(key(v,"group")?)
.bind(hash(&s))
.bind(now()+setting("ENROLL_SECONDS",600)).fetch_optional(db).await?.ok_or(CONFLICT)?;
            return Ok(json!({"enrollment":s}));
        }
        "hosts" | "host" => {
            a.require("hosts")?;
            let host = v["host"].as_str().unwrap_or("");
            if op == "host" {
                check(db, a, host, "hosts").await?;
            }
            let found = rows(
                sqlx::query(HOSTS)
                    .bind(a.can("admin"))
                    .bind(&a.groups)
                    .bind(host)
                    .bind(now() - setting("OFFLINE_SECONDS", 90)),
                db,
            )
            .await?;
            return Ok(if op == "hosts" {
                found
            } else {
                found[0].clone()
            });
        }
        "result" => {
            let r = sqlx::query("select * from tasks where id=$1")
                .bind(num(v, "task_id")?)
                .fetch_one(&mut *db)
                .await?;
            let cap = shared::capability(r.get("op")).ok_or(BAD)?;
            check(db, a, r.get("host"), cap).await?;
            if matches!(cap, "read" | "write" | "logs") {
                let i = managed(db, r.get("host"), r.get("service")).await?;
                ensure(
                    i.get::<i64, _>("rev") == r.get::<i64, _>("instance_rev"),
                    DENY,
                )?;
            }
            ensure(
                a.name == r.get::<String, _>("actor") || a.can("admin"),
                DENY,
            )?;
            return Ok(
                json!({"id":r.get::<i64,_>("id"),"state":r.get::<String,_>("state"),"result":r.get::<Option<V>,_>("result"),"expired":r.get::<i64,_>("deadline")<=now()}),
            );
        }
        _ => {}
    }
    let host = key(v, "host")?;
    match op {
        "moveHost" => {
            a.require("admin")?;
            let group = key(v, "group")?;
            sqlx::query("update hosts set grp=$2,rev=rev+1 where id=$1 and not exists (select 1 from locks where host=$1) returning id")
                .bind(host).bind(group).fetch_optional(db).await?.ok_or(CONFLICT)?;
        }
        "policy" => {
            let r = check(db, a, host, "admin").await?;
            let caps = names(v, "policy")?;
            ensure(
                caps.iter()
                    .all(|c| r.get::<Vec<String>, _>("caps").contains(c)),
                DENY,
            )?;
            sqlx::query("update hosts set policy=$2,rev=rev+1 where id=$1")
                .bind(host)
                .bind(caps)
                .execute(db)
                .await?;
        }
        "revoke" => {
            a.require("admin")?;
            sqlx::query("update hosts set
             revoked=true,secret=null,enrollment=null,monitor=null,rev=rev+1,policy='{}',seen=null where
             id=$1 returning id")
.bind(host).fetch_one(db).await?;
        }
        "instances" => {
            check(db, a, host, "hosts").await?;
            return rows(
                sqlx::query(
                    "select to_jsonb(i) from instances i where host=$1 order by id limit 500",
                )
                .bind(host),
                db,
            )
            .await;
        }
        "adopt" | "preview" => {
            check(db, a, host, "adopt").await?;
            let s = key(v, "service")?;
            let info:V=sqlx::query_scalar("select to_jsonb(i)||jsonb_build_object('nodes',array(select name from nodes where host=$1
             and service=$2 order by name)) from instances i where host=$1 and id=$2 for update")
.bind(host)
.bind(s).fetch_one(&mut *db).await?;
            let fingerprint = hash(info.to_string());
            if op == "preview" {
                return Ok(json!({"instance":info,"fingerprint":fingerprint}));
            }
            ensure(string(v, "fingerprint")? == fingerprint, CONFLICT)?;
            sqlx::query("update instances set adopted=$3,rev=rev+1 where host=$1 and id=$2")
                .bind(host)
                .bind(s)
                .bind(v["adopted"].as_bool().ok_or(BAD)?)
                .execute(db)
                .await?;
        }
        "task" | "file" => {
            let action = key(v, "op")?;
            let cap = shared::capability(action).ok_or(BAD)?;
            ensure(cap != "deploy" && !action.starts_with("file_"), DENY)?;
            if op == "file" {
                ensure(matches!(cap, "read" | "write"), BAD)?;
            }
            let r = check(db, a, host, cap).await?;
            let s = v["service"].as_str().unwrap_or("");
            ensure(s.is_empty() || id(s), BAD)?;
            let mut args = v["args"].clone();
            let rev = if matches!(cap, "logs" | "control" | "read" | "write") {
                let instance = managed(db, host, s).await?;
                if matches!(action, "read" | "write") {
                    ensure(shared::relative_file(string(&v["args"], "path")?), BAD)?;
                }
                if !args.is_object() {
                    args = json!({})
                }
                args["binding"] = instance.get::<V, _>("info")["source"].clone();
                if matches!(cap, "write" | "control") {
                    ensure(
                        sqlx::query("select 1 from locks where host=$1 and service=$2")
                            .bind(host)
                            .bind(s)
                            .fetch_optional(&mut *db)
                            .await?
                            .is_none(),
                        CONFLICT,
                    )?;
                }
                instance.get::<i64, _>("rev")
            } else {
                0
            };
            sqlx::query("select pg_advisory_xact_lock(hashtext($1))")
                .bind(host)
                .execute(&mut *db)
                .await?;
            let count:i64=sqlx::query_scalar("select count(*) from tasks where host=$1 and state in ('queued','sent') and deadline>$2").bind(host).bind(now()).fetch_one(&mut *db).await?;
            ensure(
                count < setting("MAX_PENDING_TASKS", 128),
                Error(axum::http::StatusCode::TOO_MANY_REQUESTS, "host queue full"),
            )?;
            let id: i64 = sqlx::query_scalar(
                "insert into tasks(host,actor,op,service,args,deadline,rev,instance_rev)
             values($1,$2,$3,$4,$5,$6,$7,$8) returning id",
            )
            .bind(host)
            .bind(&a.name)
            .bind(action)
            .bind(s)
            .bind(&args)
            .bind(now() + setting("TASK_SECONDS", 300))
            .bind(r.get::<i64, _>("rev"))
            .bind(rev)
            .fetch_one(db)
            .await?;
            return Ok(json!({"id":id,"url":format!("/tasks/{id}")}));
        }
        _ => return Err(MISSING),
    }
    Ok(json!({"ok":true}))
}
pub async fn register(
    State(pool): State<PgPool>,
    h: HeaderMap,
    Json(v): Json<V>,
) -> Result<Json<V>> {
    ensure(num(&v, "protocol")? == 1, BAD)?;
    let secret = token();
    let monitor = token();
    let caps = names(&v, "caps")?;
    let host:String=sqlx::query_scalar("update hosts set
             enrollment=null,secret=$2,monitor=$3,caps=$4,policy=$4,revoked=false,rev=rev+1,os=$5,arch=$6,version=$7,seen=$8
             where enrollment=$1 and expires>$8 returning id")

.bind(hash(bearer(&h)?))
.bind(hash(&secret))
.bind(hash(&monitor))
.bind(caps)
.bind(key(&v,"os")?)
.bind(key(&v,"arch")?)
.bind(key(&v,"version")?)
.bind(now()).fetch_optional(&pool).await?.ok_or(AUTH)?;
    Ok(Json(json!({"host":host,"secret":secret,"monitor":monitor})))
}
async fn agent(db: Db<'_>, h: &HeaderMap, v: &V) -> Result<PgRow> {
    ensure(num(v, "protocol")? == 1, BAD)?;
    sqlx::query(
        "update hosts set seen=$2,version=coalesce($3,version) where secret=$1 and not revoked
             returning *",
    )
    .bind(hash(bearer(h)?))
    .bind(now())
    .bind(v["version"].as_str().filter(|s| id(s)))
    .fetch_optional(db)
    .await?
    .ok_or(AUTH)
}
async fn allowed(db: Db<'_>, r: &PgRow, t: &PgRow) -> Result<()> {
    let a = auth::load(db, t.get("actor")).await?;
    let s = t.get::<&str, _>("service");
    let cap = shared::capability(t.get("op")).ok_or(BAD)?;
    let host = r.get::<&str, _>("id");
    check(db, &a, host, cap).await?;
    ensure(
        t.get::<i64, _>("deadline") > now() && t.get::<i64, _>("rev") == r.get::<i64, _>("rev"),
        CONFLICT,
    )?;
    if t.get::<i64, _>("instance_rev") != 0 {
        ensure(
            managed(db, host, s).await?.get::<i64, _>("rev") == t.get::<i64, _>("instance_rev"),
            CONFLICT,
        )?
    }
    if t.get::<&str, _>("op").starts_with("file_") {
        ensure(sqlx::query("select 1 from transfer_steps s join file_transfers f on f.id=s.transfer where s.task=$1 and f.state in ('open','inspecting','committing') and expires>$2").bind(t.get::<i64,_>("id")).bind(now()).fetch_optional(&mut *db).await?.is_some(),CONFLICT)?;
    }
    if let Some(rid) = t.get::<Option<i64>, _>("release") {
        release::valid(db, rid, &a).await?
    } else {
        ensure(a.scope.is_empty(), DENY)?;
        if matches!(cap, "write" | "control") {
            ensure(
                sqlx::query("select 1 from locks where host=$1 and service=$2")
                    .bind(host)
                    .bind(s)
                    .fetch_optional(db)
                    .await?
                    .is_none(),
                CONFLICT,
            )?;
        }
    }
    Ok(())
}
pub async fn poll(State(pool): State<PgPool>, h: HeaderMap, Json(v): Json<V>) -> Result<Json<V>> {
    let mut tx = pool.begin().await?;
    let r = agent(&mut tx, &h, &v).await?;
    let host = r.get::<&str, _>("id");
    if let Some(caps) = v.get("caps") {
        let caps = names(&json!({"caps":caps}), "caps")?;
        if caps != r.get::<Vec<String>, _>("caps") {
            sqlx::query(
                "update hosts set caps=$2,policy=array(select unnest(policy) intersect select
             unnest($2::text[])),rev=rev+1 where id=$1",
            )
            .bind(host)
            .bind(caps)
            .execute(&mut *tx)
            .await?;
            tx.commit().await?;
            return Ok(Json(json!({})));
        }
    }
    let mut out = json!({"policy":r.get::<Vec<String>,_>("policy")});
    if v["upgrade"].is_object() {
        crate::upgrades::ack(&mut tx, host, &v).await?;
    }
    if v["trial"] == true {
        tx.commit().await?;
        return Ok(Json(out));
    }
    if let Some(t) = sqlx::query(
        "select * from tasks where host=$1 and state in ('queued','sent') order by id limit 1 for
             update",
    )
    .bind(host)
    .fetch_optional(&mut *tx)
    .await?
    {
        let id = t.get::<i64, _>("id");
        let mut state = "sent";
        if let Err(e) = allowed(&mut tx, &r, &t).await {
            let message = if t.get::<i64, _>("deadline") <= now() {
                "expired"
            } else {
                e.1
            };
            sqlx::query("update tasks set args='{}',result=$2 where id=$1")
                .bind(id)
                .bind(json!({"ok":false,"error":message}))
                .execute(&mut *tx)
                .await?;
            state = if t.get::<&str, _>("state") == "sent" {
                "unknown"
            } else {
                "denied"
            };
            if let Some(rid) = t.get::<Option<i64>, _>("release") {
                sqlx::query("update releases set state=$2 where id=$1")
                    .bind(rid)
                    .bind(if state == "unknown" {
                        "unknown"
                    } else {
                        "paused"
                    })
                    .execute(&mut *tx)
                    .await?;
            }
        } else {
            out["task"] = json!(shared::Task {
                id,
                protocol: 1,
                deadline: t.get("deadline"),
                op: t.get("op"),
                service: t.get("service"),
                args: t.get("args"),
                adopted: t.get::<i64, _>("instance_rev") > 0
            })
        }
        if state == "denied" && t.get::<&str, _>("op") == "upgrade" {
            sqlx::query("update upgrades set state='denied' where task=$1")
                .bind(id)
                .execute(&mut *tx)
                .await?;
        }
        sqlx::query("update tasks set state=$2 where id=$1")
            .bind(id)
            .bind(state)
            .execute(&mut *tx)
            .await?;
    }
    tx.commit().await?;
    Ok(Json(out))
}
pub async fn receipt(
    State(pool): State<PgPool>,
    h: HeaderMap,
    Json(v): Json<V>,
) -> Result<Json<V>> {
    let mut tx = pool.begin().await?;
    let r = agent(&mut tx, &h, &v).await?;
    let host = r.get::<&str, _>("id");
    let task = num(&v, "id")?;
    let result = &v["result"];
    let ok = result["ok"].as_bool().ok_or(BAD)?;
    let t = sqlx::query("select * from tasks where host=$1 and id=$2 for update")
        .bind(host)
        .bind(task)
        .fetch_one(&mut *tx)
        .await?;
    if matches!(t.get::<&str, _>("state"), "sent" | "unknown") {
        let state = if result["unknown"] == true {
            "unknown"
        } else if ok {
            "success"
        } else {
            "failed"
        };
        sqlx::query("update tasks set state=$2,args='{}',result=$3 where id=$1")
            .bind(task)
            .bind(state)
            .bind(result)
            .execute(&mut *tx)
            .await?;
        sqlx::query("insert into audit(actor,action,target,result) values($1,$2,$3,$4)")
            .bind(t.get::<&str, _>("actor"))
            .bind(t.get::<&str, _>("op"))
            .bind(format!("{host}/{task}"))
            .bind(if ok { 200 } else { 422 })
            .execute(&mut *tx)
            .await?;
        if !ok && t.get::<&str, _>("op") == "upgrade" {
            sqlx::query("update upgrades set state='failed' where task=$1")
                .bind(task)
                .execute(&mut *tx)
                .await?;
        }
        if t.get::<&str, _>("op").starts_with("file_") {
            crate::transfers::receipt(&mut tx, &t, result).await?;
        }
        if ok && t.get::<&str, _>("op") == "discover" {
            sqlx::query("update hosts set engines=$2 where id=$1")
                .bind(host)
                .bind(&result["data"]["engines"])
                .execute(&mut *tx)
                .await?;
            for item in result["data"]["instances"]
                .as_array()
                .ok_or(BAD)?
                .iter()
                .take(500)
            {
                sqlx::query("insert into instances(host,id,info) values($1,$2,$3) on conflict(host,id) do update set
             info=$3,rev=instances.rev+(instances.info->'source' is distinct from
             $3->'source')::int,adopted=instances.adopted and instances.info->'source' is not distinct
             from $3->'source'")
.bind(host)
.bind(key(item,"id")?)
.bind(item).execute(&mut *tx).await?;
            }
        }
        if let Some(rid) = t.get::<Option<i64>, _>("release") {
            if state == "unknown" {
                sqlx::query("update releases set state='unknown' where id=$1")
                    .bind(rid)
                    .execute(&mut *tx)
                    .await?;
            } else {
                release::advance(&mut tx, rid, &t, result).await?
            }
        }
    }
    tx.commit().await?;
    Ok(Json(json!({"ok":true})))
}
