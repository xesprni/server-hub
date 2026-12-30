use crate::Params;
use axum::{
    Json, Router,
    body::Bytes,
    extract::{
        MatchedPath, Query, State,
        ws::{Message, WebSocket, WebSocketUpgrade},
    },
    response::Response,
    routing::{get, post},
};
use hub_api::*;
use std::time::Duration;
pub fn routes() -> Router<PgPool> {
    let mut router = Router::new().route("/api/server/ws", get(ws));
    for path in [
        "/api/server/config",
        "/api/server/user",
        "/api/server/UniProxy/config",
        "/api/server/UniProxy/user",
    ] {
        router = router.route(path, get(rest))
    }
    for path in [
        "/api/server/handshake",
        "/api/server/machine/nodes",
        "/api/server/machine/status",
        "/api/server/report",
        "/api/server/UniProxy/push",
        "/api/server/UniProxy/status",
        "/api/server/UniProxy/alive",
    ] {
        router = router.route(path, post(rest))
    }
    router
}
async fn authenticate(db: Db<'_>, v: &V) -> Result<Vec<i64>> {
    let secret = hash(string(v, "token")?);
    let ids: Vec<i64> = if let Ok(m) = num(v, "machine_id") {
        sqlx::query_scalar(
            "select id from nodes where machine=(select id from machines where id=$1 and
             secret=$2) and ($3::bigint is null or id=$3) order by id limit 100",
        )
        .bind(m)
        .bind(secret)
        .bind(v["node_id"].as_i64())
        .fetch_all(db)
        .await?
    } else {
        sqlx::query_scalar("select id from nodes where id=$1 and secret=$2")
            .bind(num(v, "node_id")?)
            .bind(secret)
            .fetch_all(db)
            .await?
    };
    ensure(!ids.is_empty(), AUTH)?;
    Ok(ids)
}
fn settings() -> V {
    json!({"push_interval":setting("NODE_PUSH",60),"pull_interval":setting("NODE_PULL",60)})
}
async fn data(db: Db<'_>, kind: &str, id: i64) -> Result<V> {
    match kind {
        "config" => {
            let n = sqlx::query("select port,routes from nodes where id=$1")
                .bind(id)
                .fetch_one(db)
                .await?;
            Ok(
                json!({"node_id":id,"protocol":"shadowsocks","cipher":"aes-128-gcm","server_port":n.get::<i32,_>("port"),"listen_ip":"0.0.0.0","network":"tcp","base_config":settings(),"routes":n.get::<V,_>("routes")}),
            )
        }
        "user" => {
            let users=rows(sqlx::query("select
             jsonb_build_object('id',subscription,'uuid',credential,'speed_limit',0,'device_limit',0)
             from entitlements where node=$1 order by subscription")
.bind(id),db).await?;
            Ok(json!({"users":users}))
        }
        _ => Err(BAD),
    }
}
fn add_query(v: &mut V, q: Params) -> Result<()> {
    ensure(v.is_object(), BAD)?;
    for (k, s) in q {
        v[&k] = if matches!(k.as_str(), "machine_id" | "node_id") {
            json!(s.parse::<i64>().map_err(|_| BAD)?)
        } else {
            json!(s)
        }
    }
    Ok(())
}
async fn rest(
    State(pool): State<PgPool>,
    path: MatchedPath,
    Query(q): Query<Params>,
    bytes: Bytes,
) -> Result<Json<V>> {
    let mut v = if bytes.is_empty() {
        json!({})
    } else {
        serde_json::from_slice(&bytes).map_err(|_| BAD)?
    };
    add_query(&mut v, q)?;
    let mut tx = pool.begin().await?;
    let ids = authenticate(&mut tx, &v).await?;
    let kind = path.as_str().rsplit('/').next().ok_or(BAD)?;
    let id = ids[0];
    if matches!(kind, "user" | "config" | "report" | "push") {
        ensure(v["node_id"].as_i64() == Some(id), BAD)?;
    }
    if kind == "report"
        && let Some(value) = v["metrics"].get("hub_users")
    {
        let applied: Vec<i64> = serde_json::from_value(value.clone()).map_err(|_| BAD)?;
        ensure(applied.len() <= 5000 && applied.iter().all(|i| *i > 0), BAD)?;
        let running = v["metrics"]["kernel_status"].as_bool().ok_or(BAD)?;
        ensure(running || applied.is_empty(), BAD)?;
        sqlx::query("update nodes set applied_ids=$2,ack_at=$3,kernel_running=$4 where id=$1")
            .bind(id)
            .bind(applied)
            .bind(now())
            .bind(running)
            .execute(&mut *tx)
            .await?;
    }
    let out = match kind {
        "handshake" => {
            let url = std::env::var("NODE_WS").ok();
            json!({"settings":settings(),"websocket":{"enabled":url.is_some(),"ws_url":url}})
        }
        "nodes" => {
            let ns=rows(sqlx::query("select jsonb_build_object('id',id,'name',name,'type','shadowsocks') from nodes where
             enabled and id=any($1) order by id")
.bind(&ids),&mut tx).await?;
            json!({"nodes":ns,"base_config":settings()})
        }
        "status" | "alive" => json!({"ok":true}),
        _ => {
            ensure(ids.len() == 1, BAD)?;
            match kind {
                "report" | "push" => {
                    crate::traffic::report(&mut tx, id, &v, kind == "push").await?
                }
                _ => data(&mut tx, kind, id).await?,
            }
        }
    };
    sqlx::query(
        "update nodes n set seen=$2,synced=case when $3 then $2 else synced end,ready=ready or ($4
             and exists(select 1 from releases r where state='success' and
             r.plan->'settings'->>'service'=n.service and r.plan->'settings'->'hosts' ? n.host and
             exists (select 1 from jsonb_array_elements(r.plan->'targets') target
              where target->>'host'=n.host and target->'nodes' ? n.name)
             and r.id>n.release_floor)) where id=any($1)",
    )
    .bind(ids)
    .bind(now())
    .bind(kind == "user")
    .bind(kind == "report" && v["node_id"].as_i64() == Some(id))
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(Json(out))
}
static CONNECTIONS: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(128);
async fn ws(
    State(pool): State<PgPool>,
    Query(q): Query<Params>,
    upgrade: WebSocketUpgrade,
) -> Result<Response> {
    let mut v = json!({});
    add_query(&mut v, q)?;
    let mut db = pool.acquire().await?;
    authenticate(&mut db, &v).await?;
    let permit = CONNECTIONS.try_acquire().map_err(|_| DOWN)?;
    Ok(upgrade
        .max_message_size(65536)
        .on_upgrade(move |socket| async move {
            let _permit = permit;
            let _ = stream(pool, socket, v).await;
        }))
}
async fn send(socket: &mut WebSocket, payload: V) -> Result<()> {
    tokio::time::timeout(
        Duration::from_secs(5),
        socket.send(Message::Text(payload.to_string().into())),
    )
    .await
    .map_err(|_| DOWN)?
    .map_err(|_| DOWN)
}
async fn stream(pool: PgPool, mut socket: WebSocket, v: V) -> Result<()> {
    socket
        .send(Message::Text(
            json!({"event":"auth.success"}).to_string().into(),
        ))
        .await
        .map_err(|_| DOWN)?;
    let mut snapshots: std::collections::HashMap<i64, V> = std::collections::HashMap::new();
    let mut users: std::collections::HashMap<i64, Vec<V>> = std::collections::HashMap::new();
    let mut refresh = tokio::time::Instant::now();
    let mut members: Option<Vec<i64>> = None;
    let mut tick = tokio::time::interval(Duration::from_secs(setting("NODE_SYNC", 5) as u64));
    tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
    loop {
        tokio::select! {
            message=socket.recv()=>{
                if !matches!(message,Some(Ok(Message::Text(_)|Message::Ping(_)|Message::Pong(_)))){return Ok(())}
                continue
            },
            _=tick.tick()=>{}
        }
        let ids = {
            let mut c = pool.acquire().await?;
            authenticate(&mut c, &v).await?
        };
        let reconcile = tokio::time::Instant::now() >= refresh;
        if reconcile {
            refresh = tokio::time::Instant::now()
                + Duration::from_secs(setting("NODE_PULL", 60).min(60) as u64)
        }
        if v["machine_id"].is_number() {
            let active: Vec<i64> =
                sqlx::query_scalar("select id from nodes where id=any($1) and enabled order by id")
                    .bind(&ids)
                    .fetch_all(&pool)
                    .await?;
            if members.as_ref().is_some_and(|prior| prior != &active) {
                let mut db = pool.acquire().await?;
                let ns=rows(sqlx::query("select jsonb_build_object('id',id,'name',name,'type','shadowsocks') from nodes where id=any($1) order by id").bind(&active),&mut db).await?;
                send(
                    &mut socket,
                    json!({"event":"sync.nodes","data":{"nodes":ns}}),
                )
                .await?;
            }
            members = Some(active);
        }
        for id in ids {
            let (config, list) = {
                let mut c = pool.acquire().await?;
                (
                    data(&mut c, "config", id).await?,
                    data(&mut c, "user", id).await?,
                )
            };
            if snapshots.get(&id) != Some(&config) {
                send(&mut socket,json!({"event":"sync.config","data":{"node_id":id,"timestamp":now(),"config":config}})).await?;
                snapshots.insert(id, config);
            }
            let entries = list["users"].as_array().ok_or(BAD)?;
            // Full, repeatable snapshots include [] on first connection and after revocation.
            if reconcile || users.get(&id) != Some(entries) {
                send(&mut socket,json!({"event":"sync.users","data":{"node_id":id,"timestamp":now(),"users":entries}})).await?;
                users.insert(id, entries.clone());
            }
            sqlx::query("update nodes set seen=$2,synced=$2 where id=$1")
                .bind(id)
                .bind(now())
                .execute(&pool)
                .await?;
        }
    }
}
