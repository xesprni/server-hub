use crate::{controller::admin, service::Hub};
use axum::Router;
pub(crate) fn routes() -> Router<Hub> {
    admin::<super::Nodes>(&[
        ("post", "/machines", "machine"),
        ("get", "/machines", "machines"),
        ("post", "/machines/{machine_id}/rotate-key", "rotateMachine"),
        ("post", "/machines/{machine_id}/revoke", "revokeMachine"),
        ("post", "/nodes/{node_id}/rotate-key", "rotateNode"),
        ("post", "/nodes/{node_id}/revoke", "revokeNode"),
        ("get", "/nodes", "nodes"),
        ("post", "/nodes", "node"),
        ("patch", "/nodes/{node_id}", "editNode"),
        ("get", "/node-groups", "nodeGroups"),
        ("get", "/api/nodes", "nodes"),
        ("get", "/api/node-groups", "groupList"),
        ("post", "/api/node-groups", "groupCreate"),
        ("get", "/api/node-groups/{node_group_id}", "groupDetail"),
        ("patch", "/api/node-groups/{node_group_id}", "groupEdit"),
        (
            "post",
            "/api/node-groups/{node_group_id}/members/batch",
            "groupBatch",
        ),
        ("delete", "/api/node-groups/{node_group_id}", "groupDelete"),
    ])
    .merge(protocol())
}
use crate::{controller::Params, domain::*};
use axum::{
    Json,
    body::Bytes,
    extract::{Query, State},
    response::Response,
    routing::{get, post},
};

use crate::config::setting;
use axum::extract::{
    MatchedPath,
    ws::{Message, WebSocket, WebSocketUpgrade},
};
use std::{collections::HashMap, time::Duration};
fn protocol() -> Router<Hub> {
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

fn identity(v: &mut V) -> Result<NodeIdentity> {
    let secret = hash(string(v, "token")?);
    v.as_object_mut().ok_or(BAD)?.remove("token");
    let parse = |k: &str| {
        if v.get(k).is_some() {
            num(v, k).map(Some)
        } else {
            Ok(None)
        }
    };
    Ok(NodeIdentity {
        secret,
        machine: parse("machine_id")?,
        node: parse("node_id")?,
    })
}
async fn rest(
    State(hub): State<Hub>,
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
    let auth = identity(&mut v)?;
    let kind = path.as_str().rsplit('/').next().ok_or(BAD)?;
    hub.panel(&auth, kind, &v).await.map(Json)
}
static CONNECTIONS: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(128);
async fn ws(
    State(hub): State<Hub>,
    Query(q): Query<Params>,
    upgrade: WebSocketUpgrade,
) -> Result<Response> {
    let mut v = json!({});
    add_query(&mut v, q)?;
    let auth = identity(&mut v)?;
    hub.authorize_node(&auth).await?;
    let permit = CONNECTIONS.try_acquire().map_err(|_| DOWN)?;
    Ok(upgrade
        .max_message_size(65536)
        .on_upgrade(move |socket| async move {
            let _permit = permit;
            let _ = stream(hub, socket, auth).await;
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

async fn stream(hub: Hub, mut socket: WebSocket, auth: NodeIdentity) -> Result<()> {
    send(&mut socket, json!({"event":"auth.success"})).await?;
    let mut snapshots = HashMap::new();
    let mut users = HashMap::new();
    let mut members = None;
    let mut tick = tokio::time::interval(Duration::from_secs(setting("NODE_SYNC", 5) as u64));
    tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
    let mut refresh = tokio::time::Instant::now();
    loop {
        tokio::select! {
            message=socket.recv()=>{
                if !matches!(message,Some(Ok(Message::Text(_)|Message::Ping(_)|Message::Pong(_)))){return Ok(())}
                continue
            }
            _=tick.tick()=>{}
        }
        let (current, data) = match hub.node_snapshot(&auth).await {
            Ok(v) => v,
            Err(e) => {
                if e == AUTH {
                    for id in users.keys() {
                        let _=send(&mut socket,json!({"event":"sync.users","data":{"node_id":id,"timestamp":now(),"users":[]}})).await;
                    }
                    if auth.machine.is_some() {
                        let _ = send(
                            &mut socket,
                            json!({"event":"sync.nodes","data":{"nodes":[]}}),
                        )
                        .await;
                    }
                    let _ = socket.send(Message::Close(None)).await;
                }
                return Err(e);
            }
        };
        if auth.machine.is_some() && members.as_ref().is_some_and(|prior| prior != &current) {
            send(
                &mut socket,
                json!({"event":"sync.nodes","data":{"nodes":current}}),
            )
            .await?;
        }
        snapshots.retain(|id, _| current.iter().any(|v| v["id"] == *id));
        users.retain(|id, _| current.iter().any(|v| v["id"] == *id));
        members = Some(current);
        let reconcile = tokio::time::Instant::now() >= refresh;
        if reconcile {
            refresh = tokio::time::Instant::now()
                + Duration::from_secs(setting("NODE_PULL", 60).min(60) as u64)
        }
        for (id, config, entries, pending) in data {
            if snapshots.get(&id) != Some(&config) {
                send(&mut socket,json!({"event":"sync.config","data":{"node_id":id,"timestamp":now(),"config":config}})).await?;
                snapshots.insert(id, config);
            }
            if pending || reconcile || users.get(&id) != Some(&entries) {
                send(&mut socket,json!({"event":"sync.users","data":{"node_id":id,"timestamp":now(),"users":entries}})).await?;
                users.insert(id, entries);
            }
        }
    }
}

use crate::registry::NodeIdentity;
