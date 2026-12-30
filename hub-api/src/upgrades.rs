use crate::{
    auth::{Actor, load},
    hosts,
};
use hub_api::*;
async fn schedule(db: Db<'_>, a: &Actor, job: &PgRow) -> Result<()> {
    let index = job.get::<i32, _>("step") as usize;
    let hosts = job.get::<Vec<String>, _>("hosts");
    let host = hosts.get(index).ok_or(CONFLICT)?;
    let h = hosts::check(db, a, host, "upgrade").await?;
    let args = json!({"digest":job.get::<&str,_>("digest"),"version":job.get::<&str,_>("version")});
    let id:i64=sqlx::query_scalar("insert into tasks(host,actor,op,service,args,deadline,rev,instance_rev) values($1,$2,'upgrade','',$3,$4,$5,0) returning id")
        .bind(host).bind(&a.name).bind(args).bind(now()+setting("TASK_SECONDS",300)).bind(h.get::<i64,_>("rev")).fetch_one(&mut *db).await?;
    sqlx::query("update upgrades set task=$2 where id=$1")
        .bind(job.get::<i64, _>("id"))
        .bind(id)
        .execute(db)
        .await?;
    Ok(())
}
pub async fn manage(db: Db<'_>, a: &Actor, v: &V, create: bool) -> Result<V> {
    a.require("upgrade")?;
    if !create {
        return rows(sqlx::query("select to_jsonb(u) from upgrades u where $1 or (actor=$2 and not exists(select 1 from hosts h where h.id=any(u.hosts) and not h.grp=any($3))) order by id desc limit 100").bind(a.can("admin")).bind(&a.name).bind(&a.groups),db).await;
    }
    let hosts = names(v, "hosts")?;
    ensure(
        !hosts.is_empty()
            && hosts.len() <= 30
            && hosts.iter().collect::<std::collections::HashSet<_>>().len() == hosts.len(),
        BAD,
    )?;
    let digest = string(v, "digest")?;
    ensure(shared::digest(digest), BAD)?;
    for h in &hosts {
        hosts::check(db, a, h, "upgrade").await?;
    }
    sqlx::query("select pg_advisory_xact_lock(324831)")
        .execute(&mut *db)
        .await?;
    ensure(
        sqlx::query("select 1 from upgrades where hosts && $1 and state='running'")
            .bind(&hosts)
            .fetch_optional(&mut *db)
            .await?
            .is_none(),
        CONFLICT,
    )?;
    let job = sqlx::query(
        "insert into upgrades(actor,hosts,version,digest) values($1,$2,$3,$4) returning *",
    )
    .bind(&a.name)
    .bind(hosts)
    .bind(key(v, "version")?)
    .bind(digest)
    .fetch_one(&mut *db)
    .await?;
    schedule(db, a, &job).await?;
    Ok(json!({"id":job.get::<i64,_>("id"),"state":"running"}))
}
pub async fn ack(db: Db<'_>, host: &str, v: &V) -> Result<()> {
    let task = num(&v["upgrade"], "task")?;
    let Some(job)=sqlx::query("select u.* from upgrades u join tasks t on t.id=u.task where t.host=$1 and t.id=$2 and t.state='success' and u.state='running' for update of u").bind(host).bind(task).fetch_optional(&mut *db).await? else{return Ok(())};
    let passed =
        v["upgrade"]["state"] == "success" && v["version"] == job.get::<&str, _>("version");
    let more = job.get::<i32, _>("step") + 1 < job.get::<Vec<String>, _>("hosts").len() as i32;
    let state = if !passed {
        "failed"
    } else if more {
        "running"
    } else {
        "success"
    };
    let job=sqlx::query("update upgrades set step=step+1,state=$2,results=results||jsonb_build_array($3::jsonb) where id=$1 returning *")
        .bind(job.get::<i64,_>("id")).bind(state).bind(json!({"host":host,"task":task,"actual":v["version"],"ok":passed,"at":now()})).fetch_one(&mut *db).await?;
    if more && passed {
        let next = async {
            let actor = load(db, job.get("actor")).await?;
            ensure(actor.scope.is_empty(), DENY)?;
            schedule(db, &actor, &job).await
        }
        .await;
        if next.is_err() {
            sqlx::query("update upgrades set state='denied' where task=$1")
                .bind(task)
                .execute(db)
                .await?;
        }
    }
    Ok(())
}
