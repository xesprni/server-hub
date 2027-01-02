//! One decision per database, independent of the version of the data package.
//! Called inside the target bootstrap transaction, under its advisory lock.
mod catalog;
use crate::database_error;
use anyhow::{Result, ensure};
use serde_json::{Value as V, json};
use shared::routing::{plan, registry};
use sqlx::PgConnection;
use std::collections::BTreeMap;

const REVISION: &str = "native-composition-3";

fn plans(ids: &BTreeMap<String, i64>) -> Result<Vec<(&'static str, V, bool)>> {
    let v2 = ids["data"];
    Ok(vec![
        ("Mihomo · 默认分流", plan::build(true, ids), true),
        ("Shadowrocket · 默认分流", plan::build(false, ids), true),
        ("Shadowrocket · 广告拦截", plan::module(v2), true),
    ])
}
async fn insert(db: &mut PgConnection) -> Result<()> {
    let mut ids = BTreeMap::new();
    for row in registry::SOURCES.iter() {
        let [name, repo, reference, path, adapter, license, _] = row;
        let mut origin = json!({"repo":repo,"reference":reference,"path":path,"adapter":adapter});
        if adapter == "v2fly" {
            origin["compose"] = json!(true);
        }
        let active = catalog::install(db, &origin, license).await?;

        let id:i64=sqlx::query_scalar(
            "INSERT INTO public.routing_sources(name,grp,actor,spec,revision,draft,deleted,enabled,active,
             checked,synced,hours,running,started,error)
             VALUES ($1,'*','$bootstrap',$2::text::jsonb,1,false,false,$4,$3,0,0,0,0,0,'') RETURNING id")
             .bind(name).bind(origin.to_string()).bind(&active).bind(true).fetch_one(&mut *db).await
             .map_err(|e|database_error("routing source",e))?;
        sqlx::query(
            "INSERT INTO public.routing_history(source,at,actor,status,sha,prior,details)
           VALUES ($1,extract(epoch FROM now())::bigint,'$bootstrap','registered',$2,'','{}')",
        )
        .bind(id)
        .bind(active)
        .execute(&mut *db)
        .await
        .map_err(|e| database_error("routing registration", e))?;
        ensure!(
            ids.insert(path.clone(), id).is_none(),
            "duplicate native source path"
        );
    }
    for (name, spec, enabled) in plans(&ids)? {
        sqlx::query(
            "INSERT INTO public.routing_plans(grp,name,enabled,revision,spec)
            VALUES ('default',$1,$2,1,$3::text::jsonb)",
        )
        .bind(name)
        .bind(enabled)
        .bind(spec.to_string())
        .execute(&mut *db)
        .await
        .map_err(|e| database_error("routing plan", e))?;
    }
    Ok(())
}

pub(super) async fn initialize(db: &mut PgConnection) -> Result<()> {
    let done: bool = sqlx::query_scalar("SELECT EXISTS (SELECT FROM hub_bootstrap.routing_seed)")
        .fetch_one(&mut *db)
        .await
        .map_err(|e| database_error("routing ledger", e))?;
    if done {
        return Ok(());
    }
    // Old applications need not know the bootstrap advisory lock. Exclude
    // concurrent writers before the first read and keep locks through commit.
    sqlx::raw_sql("SET LOCAL ROLE hub_owner;
        LOCK TABLE public.routing_sources, public.routing_versions, public.routing_files,
        public.routing_history, public.routing_plans, public.routing_links IN SHARE ROW EXCLUSIVE MODE")
        .execute(&mut *db).await.map_err(|e|database_error("routing lock",e))?;
    let occupied: bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT FROM public.routing_sources)
        OR EXISTS(SELECT FROM public.routing_versions) OR EXISTS(SELECT FROM public.routing_files)
        OR EXISTS(SELECT FROM public.routing_history) OR EXISTS(SELECT FROM public.routing_plans)
        OR EXISTS(SELECT FROM public.routing_links)",
    )
    .fetch_one(&mut *db)
    .await
    .map_err(|e| database_error("routing inventory", e))?;
    if !occupied {
        insert(db).await?;
    }
    sqlx::query("RESET ROLE")
        .execute(&mut *db)
        .await
        .map_err(|e| database_error("routing role reset", e))?;
    sqlx::query("INSERT INTO hub_bootstrap.routing_seed(decision,revision) VALUES($1,$2)")
        .bind(if occupied { "preserved" } else { "installed" })
        .bind(REVISION)
        .execute(db)
        .await
        .map_err(|e| database_error("routing ledger decision", e))?;
    Ok(())
}
