use crate::{auth::Actor, hosts};
use hub_api::*;
fn scope(v: &V) -> Result<String> {
    Ok(format!("{}/{}", key(v, "service")?, key(v, "environment")?))
}
fn next(strategy: &str, ok: bool, back: bool, index: i32, count: i32) -> (&'static str, i32, bool) {
    if back {
        if !ok {
            return ("blocked", index, true);
        }
        match strategy {
            "all" if index > 0 => ("running", index - 1, true),
            "all" => ("reverted", 0, true),
            "continue" => {
                if index + 1 == count {
                    ("partial", index, false)
                } else {
                    ("running", index + 1, false)
                }
            }
            _ => ("paused", index, false),
        }
    } else if ok {
        if index + 1 == count {
            ("success", index, false)
        } else {
            ("running", index + 1, false)
        }
    } else if strategy == "manual" {
        ("paused", index, false)
    } else {
        ("running", index, true)
    }
}
async fn snapshot(db: Db<'_>, a: &Actor, artifact: i64) -> Result<V> {
    let r = sqlx::query(
        "select a.scope,a.info,p.settings,p.rev from artifacts a join policies p using(scope) where
             a.id=$1 for share",
    )
    .bind(artifact)
    .fetch_one(&mut *db)
    .await?;
    let scope = r.get::<&str, _>("scope");
    a.scoped(scope)?;
    let info = r.get::<V, _>("info");
    let settings = r.get::<V, _>("settings");
    let s = key(&settings, "service")?;
    let mut targets = vec![];
    let mut unsafe_back = !info["compatible"].as_bool().unwrap_or(false);
    for host in names(&settings, "hosts")? {
        let h = hosts::check(db, a, &host, "deploy").await?;
        ensure(
            h.get::<&str, _>("arch") == info["arch"] && h.get::<&str, _>("os") == info["os"],
            Error(
                axum::http::StatusCode::CONFLICT,
                "incompatible target platform",
            ),
        )?;
        let i = hosts::managed(db, &host, s).await?;
        let current = i.get::<V, _>("info");
        ensure(
            current["ready"] == true && current["kind"] == info["kind"],
            Error(
                axum::http::StatusCode::CONFLICT,
                "runtime unavailable or wrong artifact type",
            ),
        )?;
        if let Some(entries) = current.get("approved") {
            ensure(
                entries[string(&info, "digest")?] == info["config"],
                Error(
                    axum::http::StatusCode::CONFLICT,
                    "artifact or configuration not approved locally",
                ),
            )?;
        }
        unsafe_back |= current["recoverable"] != true;
        let nodes = rows(
            sqlx::query(
                "select to_jsonb(n.name) from nodes n where host=$1 and service=$2 order by id",
            )
            .bind(&host)
            .bind(s),
            db,
        )
        .await?;
        targets.push(json!({"host":host,"rev":h.get::<i64,_>("rev"),"instance_rev":i.get::<i64,_>("rev"),"binding":current["source"],"previous":current["version"],"nodes":nodes}));
    }
    Ok(
        json!({"scope":scope,"artifact":artifact,"info":info,"settings":settings,"policy_rev":r.get::<i64,_>("rev"),"targets":targets,"exception":unsafe_back}),
    )
}
pub async fn valid(db: Db<'_>, rid: i64, a: &Actor) -> Result<()> {
    let r = sqlx::query("select * from releases where id=$1 for share")
        .bind(rid)
        .fetch_one(&mut *db)
        .await?;
    ensure(r.get::<&str, _>("state") == "running", CONFLICT)?;
    let plan = r.get::<V, _>("plan");
    let approvals = r.get::<V, _>("approvals");
    for role in ["approve", "exception"] {
        if let Some(actor) = approvals[role]["by"].as_str() {
            let reviewer = crate::auth::load(db, actor).await?;
            reviewer.require(role)?;
            for target in plan["targets"].as_array().ok_or(BAD)? {
                let grp: String = sqlx::query_scalar("select grp from hosts where id=$1")
                    .bind(key(target, "host")?)
                    .fetch_one(&mut *db)
                    .await?;
                reviewer.group(&grp)?;
            }
        }
    }
    let mut actual = snapshot(db, a, r.get("artifact")).await?;
    let mut expected = plan.clone();
    expected.as_object_mut().ok_or(BAD)?.remove("recovery");
    for (i, t) in actual["targets"]
        .as_array_mut()
        .ok_or(BAD)?
        .iter_mut()
        .enumerate()
    {
        t["previous"] = expected["targets"][i]["previous"].clone()
    }
    ensure(actual == expected, CONFLICT)
}
async fn enqueue(
    db: Db<'_>,
    rid: i64,
    plan: &V,
    actor: &str,
    index: i32,
    back: bool,
) -> Result<()> {
    let t = &plan["targets"][index as usize];
    let host = key(t, "host")?;
    let settings = &plan["settings"];
    let s = key(settings, "service")?;
    let args = json!({"info":plan["info"],"requires_probe":t["nodes"].as_array().is_some_and(|ns|!ns.is_empty()),"binding":t["binding"],"previous":t["previous"],"release":rid,"exception":plan["exception"],"grace":settings["grace"],"timeout":settings["timeout"]});
    sqlx::query(
        "insert into tasks(host,actor,op,service,args,deadline,rev,instance_rev,release)
             values($1,$2,$3,$4,$5,$6,$7,$8,$9)",
    )
    .bind(host)
    .bind(actor)
    .bind(if back { "rollback" } else { "deploy" })
    .bind(s)
    .bind(args)
    .bind(now() + setting("RELEASE_SECONDS", 900))
    .bind(num(t, "rev")?)
    .bind(num(t, "instance_rev")?)
    .bind(rid)
    .execute(db)
    .await?;
    Ok(())
}
async fn start(db: Db<'_>, a: &Actor, mut plan: V, v: &V) -> Result<V> {
    let recovery = v.get("recovery").cloned();
    if plan["exception"] == true {
        let recovery = recovery.ok_or(Error(
            axum::http::StatusCode::CONFLICT,
            "recovery plan and exception approval required",
        ))?;
        for k in ["owner", "steps", "verify"] {
            string(&recovery, k)?;
        }
        plan["recovery"] = recovery
    }
    let scope = string(&plan, "scope")?;
    let state = if plan["settings"]["mode"] == "approval" || plan["exception"] == true {
        "pending"
    } else {
        "running"
    };
    let rid: i64 = sqlx::query_scalar(
        "insert into releases(scope,actor,artifact,plan,state) values($1,$2,$3,$4,$5) returning id",
    )
    .bind(scope)
    .bind(&a.name)
    .bind(num(&plan, "artifact")?)
    .bind(&plan)
    .bind(state)
    .fetch_one(&mut *db)
    .await?;
    if state == "running" {
        lock(db, rid, &plan).await?;
        enqueue(db, rid, &plan, &a.name, 0, false).await?
    }
    Ok(json!({"id":rid,"state":state,"artifact":plan["artifact"]}))
}
async fn lock(db: Db<'_>, rid: i64, plan: &V) -> Result<()> {
    for target in plan["targets"].as_array().ok_or(BAD)? {
        sqlx::query("insert into locks values($1,$2,$3)")
            .bind(key(target, "host")?)
            .bind(key(&plan["settings"], "service")?)
            .bind(rid)
            .execute(&mut *db)
            .await?;
    }
    ensure(sqlx::query("select 1 from releases where scope=$1 and id>$2 and state not in ('pending','rejected')")
.bind(string(plan,"scope")?)
.bind(rid).fetch_optional(db).await?.is_none(),CONFLICT)
}
async fn transition(db: Db<'_>, rid: i64, state: &str, index: i32, log: V) -> Result<()> {
    sqlx::query(
        "update releases set state=$2,cursor=$3,history=history||jsonb_build_array($4::jsonb) where
             id=$1",
    )
    .bind(rid)
    .bind(state)
    .bind(index)
    .bind(log)
    .execute(&mut *db)
    .await?;
    if matches!(state, "success" | "partial" | "reverted" | "aborted") {
        sqlx::query("delete from locks where release=$1")
            .bind(rid)
            .execute(db)
            .await?;
    }
    Ok(())
}
pub async fn advance(db: Db<'_>, rid: i64, t: &PgRow, result: &V) -> Result<()> {
    let r = sqlx::query("select * from releases where id=$1 for update")
        .bind(rid)
        .fetch_one(&mut *db)
        .await?;
    let plan = r.get::<V, _>("plan");
    let index = r.get::<i32, _>("cursor");
    let host = t.get::<&str, _>("host");
    let back = t.get::<&str, _>("op") == "rollback";
    let expected = if back {
        &plan["targets"][index as usize]["previous"]
    } else {
        &plan["info"]["digest"]
    };
    let ok = result["ok"] == true
        && result["data"]["version"] == *expected
        && result["data"]["healthy"] == true;
    let strategy = if plan["exception"] == true || result["unchanged"] == true {
        "manual"
    } else {
        key(&plan["settings"], "strategy")?
    };
    let (mut state, n, undo) = next(
        strategy,
        ok,
        back,
        index,
        plan["targets"].as_array().ok_or(BAD)?.len() as i32,
    );
    if state == "success"
        && r.get::<V, _>("history")
            .as_array()
            .unwrap()
            .iter()
            .any(|h| h["ok"] == false)
    {
        state = "partial"
    }
    let version = if back {
        &plan["targets"][index as usize]["previous"]
    } else {
        &plan["info"]["digest"]
    };
    if ok {
        sqlx::query("update instances set info=jsonb_set(info,'{version}',$3::jsonb) where host=$1 and id=$2")
.bind(host)
.bind(t.get::<&str,_>("service"))
.bind(version).execute(&mut *db).await?;
    }
    transition(db,rid,state,n,json!({"task":t.get::<i64,_>("id"),"host":host,"rollback":back,"ok":ok,"at":now(),"error":result["error"],"version":version,"reconciled":result["data"]["reconciled"],"actual":result["data"]["version"]})).await?;
    if state == "running" {
        enqueue(db, rid, &plan, r.get("actor"), n, undo).await?
    }
    Ok(())
}
async fn decide(db: Db<'_>, a: &Actor, v: &V) -> Result<V> {
    let rid = num(v, "release_id")?;
    let action = key(v, "action")?;
    let r = sqlx::query("select * from releases where id=$1 for update")
        .bind(rid)
        .fetch_one(&mut *db)
        .await?;
    let plan = r.get::<V, _>("plan");
    let actor = r.get::<&str, _>("actor");
    for t in plan["targets"].as_array().ok_or(BAD)? {
        let grp: String = sqlx::query_scalar("select grp from hosts where id=$1")
            .bind(key(t, "host")?)
            .fetch_one(&mut *db)
            .await?;
        a.group(&grp)?
    }
    let mut index = r.get::<i32, _>("cursor");
    let mut state = "running";
    match r.get::<&str, _>("state") {
        "pending" => {
            a.require(if action == "exception" {
                "exception"
            } else {
                "approve"
            })?;
            ensure(actor != a.name, DENY)?;
            ensure(matches!(action, "approve" | "exception" | "reject"), BAD)?;
            let mut approvals = r.get::<V, _>("approvals");
            approvals[action] = json!({"by":a.name,"at":now()});
            sqlx::query("update releases set approvals=$2 where id=$1")
                .bind(rid)
                .bind(&approvals)
                .execute(&mut *db)
                .await?;
            if action == "reject" {
                state = "rejected"
            } else if (plan["exception"] == true && approvals["exception"].is_null())
                || (plan["settings"]["mode"] == "approval" && approvals["approve"].is_null())
            {
                state = "pending"
            } else {
                let initiator = crate::auth::load(db, actor).await?;
                let mut expected = plan.clone();
                expected.as_object_mut().unwrap().remove("recovery");
                ensure(
                    snapshot(db, &initiator, r.get("artifact")).await? == expected,
                    CONFLICT,
                )?;
                lock(db, rid, &plan).await?
            }
        }
        "paused" | "blocked" => {
            a.require("deploy")?;
            match action {
                "retry" => {}
                "rollback" => ensure(plan["exception"] == false, DENY)?,
                "abort" => state = "aborted",
                "skip" => {
                    index += 1;
                    if index as usize >= plan["targets"].as_array().unwrap().len() {
                        state = "partial"
                    }
                }
                _ => return Err(BAD),
            }
        }
        _ => return Err(CONFLICT),
    }
    transition(
        db,
        rid,
        state,
        index,
        json!({"action":action,"by":a.name,"at":now()}),
    )
    .await?;
    if state == "running" {
        enqueue(db, rid, &plan, actor, index, action == "rollback").await?
    }
    Ok(json!({"id":rid,"state":state}))
}
pub async fn manage(db: Db<'_>, a: &Actor, op: &str, v: &V) -> Result<V> {
    match op {
        "configure" => {
            a.require("policy")?;
            // Changing a policy also requires access to the hosts it currently covers.
            let old: Option<V> =
                sqlx::query_scalar("select settings from policies where scope=$1 for update")
                    .bind(scope(v)?)
                    .fetch_optional(&mut *db)
                    .await?;
            if let Some(old) = old {
                for host in names(&old, "hosts")? {
                    let g: String = sqlx::query_scalar("select grp from hosts where id=$1")
                        .bind(host)
                        .fetch_one(&mut *db)
                        .await?;
                    a.group(&g)?;
                }
            }
            let scope = scope(v)?;
            let hosts = names(v, "hosts")?;
            ensure(
                !hosts.is_empty()
                    && hosts.len() == hosts.iter().collect::<std::collections::HashSet<_>>().len(),
                BAD,
            )?;
            for h in hosts {
                let g: String = sqlx::query_scalar("select grp from hosts where id=$1")
                    .bind(h)
                    .fetch_one(&mut *db)
                    .await?;
                a.group(&g)?
            }
            ensure(
                matches!(key(v, "mode")?, "manual" | "auto" | "approval")
                    && matches!(key(v, "strategy")?, "pause" | "all" | "continue" | "manual"),
                BAD,
            )?;
            sqlx::query(
                "insert into policies values($1,$2,1) on conflict(scope) do update set
             settings=$2,rev=policies.rev+1",
            )
            .bind(scope)
            .bind(v)
            .execute(db)
            .await?;
            Ok(json!({"ok":true}))
        }
        "artifact" => {
            a.require("register")?;
            ensure(
                v.as_object().is_some_and(|o| {
                    o.keys().all(|k| {
                        matches!(
                            k.as_str(),
                            "service"
                                | "environment"
                                | "version"
                                | "config"
                                | "digest"
                                | "event"
                                | "os"
                                | "arch"
                                | "kind"
                                | "compatible"
                        )
                    })
                }),
                BAD,
            )?;
            let scope = scope(v)?;
            a.scoped(&scope)?;
            let digest = string(v, "digest")?;
            ensure(
                digest.len() == 64 && digest.bytes().all(|c| c.is_ascii_hexdigit()),
                BAD,
            )?;
            for k in ["os", "arch", "version", "config", "event"] {
                key(v, k)?;
            }
            ensure(
                matches!(
                    key(v, "kind")?,
                    "docker" | "podman" | "compose" | "package" | "github"
                ),
                BAD,
            )?;
            let row=sqlx::query("insert into artifacts(scope,info,actor,event) values($1,$2,$3,$4) on conflict(actor,event)
             do update set event=$4 returning id,info,(xmax=0) fresh")
.bind(&scope)
.bind(v)
.bind(&a.name)
.bind(key(v,"event")?).fetch_one(&mut *db).await?;
            ensure(row.get::<V, _>("info") == *v, CONFLICT)?;
            let id = row.get::<i64, _>("id");
            if !row.get::<bool, _>("fresh") {
                return Ok(sqlx::query_scalar("select jsonb_build_object('artifact',artifact,'id',id,'state',state) from releases where
             artifact=$1 order by id limit 1")
.bind(id).fetch_optional(db).await?.unwrap_or(json!({"artifact":id})));
            }
            let mode: Option<String> =
                sqlx::query_scalar("select settings->>'mode' from policies where scope=$1")
                    .bind(scope)
                    .fetch_optional(&mut *db)
                    .await?;
            if mode.is_some_and(|m| m != "manual") && a.can("deploy") {
                let p = snapshot(db, a, id).await?;
                if p["exception"] != true {
                    return start(db, a, p, v).await;
                }
                return Ok(json!({"artifact":id,"state":"recovery_required"}));
            }
            Ok(json!({"artifact":id}))
        }
        "nodePlan" | "nodeDeploy" => {
            a.require("nodes")?;
            a.require("deploy")?;
            let n=sqlx::query("select name,host,service from nodes where id=$1 and enabled and host is not null for share")
                .bind(num(v,"node_id")?).fetch_one(&mut *db).await?;
            let mut p = snapshot(db, a, num(v, "artifact")?).await?;
            let name = n.get::<String, _>("name");
            let host = n.get::<&str, _>("host");
            ensure(
                p["settings"]["service"] == n.get::<&str, _>("service")
                    && p["targets"].as_array().is_some_and(|ts| {
                        ts.iter().any(|t| {
                            t["host"] == host
                                && t["nodes"]
                                    .as_array()
                                    .is_some_and(|ns| ns.contains(&json!(name)))
                        })
                    }),
                DENY,
            )?;
            if op == "nodePlan" {
                p["node_id"] = v["node_id"].clone();
                Ok(p)
            } else {
                start(db, a, p, v).await
            }
        }
        "plan" | "release" => {
            a.require("deploy")?;
            let p = snapshot(db, a, num(v, "artifact")?).await?;
            if op == "plan" {
                Ok(p)
            } else {
                start(db, a, p, v).await
            }
        }
        "decide" => decide(db, a, v).await,
        "artifacts" => {
            a.require("register")?;
            rows(sqlx::query("select to_jsonb(a) from artifacts a where actor=$1 or $2 order by id desc limit 100")
.bind(&a.name)
.bind(a.can("admin")),db).await
        }
        "policies" => {
            a.require("policy")?;
            rows(sqlx::query("select to_jsonb(p) from policies p where $1 or not exists(select 1 from hosts h where
             settings->'hosts' ? h.id and not grp=any($2)) limit 200")
.bind(a.can("admin"))
.bind(&a.groups),db).await
        }
        _ => {
            ensure(
                a.can("deploy") || a.can("approve") || a.can("exception") || a.can("register"),
                DENY,
            )?;
            let rs=rows(sqlx::query("select to_jsonb(r) from releases r where ($1 or not exists(select 1 from hosts h where
             plan->'settings'->'hosts' ? h.id and not grp=any($2))) and ($3='' or scope=$3) and
             ($4::bigint is null or id=$4) order by id desc limit 100")
.bind(a.can("admin"))
.bind(&a.groups)
.bind(&a.scope)
.bind(v["release_id"].as_i64()),db).await?;
            if op == "detail" {
                rs[0].as_object().ok_or(DENY)?;
                return Ok(rs[0].clone());
            }
            Ok(rs)
        }
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn strategies() {
        for s in ["pause", "all", "continue", "manual"] {
            let mut r = next(s, true, false, 0, 3);
            assert_eq!(r, ("running", 1, false));
            r = next(s, false, false, 1, 3);
            if s == "manual" {
                assert_eq!(r, ("paused", 1, false));
                continue;
            }
            assert!(r.2);
            assert_eq!(
                next(s, true, true, 1, 3),
                match s {
                    "pause" => ("paused", 1, false),
                    "all" => ("running", 0, true),
                    _ => ("running", 2, false),
                }
            );
            assert_eq!(next(s, false, true, 1, 3).0, "blocked");
        }
    }
}
