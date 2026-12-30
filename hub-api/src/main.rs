mod archive;
mod auth;
mod formats;
mod hosts;
mod node;
mod release;
mod subscriptions;
mod traffic;
use auth::Actor;
use axum::{
    Extension, Json, Router,
    body::Bytes,
    extract::{DefaultBodyLimit, Path, Query, State},
    http::{HeaderMap, HeaderValue, Method, StatusCode, header},
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::{get, patch, post, put},
};
use hub_api::*;
use std::{collections::HashMap, env, time::Duration};
use tower_http::{cors::CorsLayer, timeout::TimeoutLayer};
type Params = HashMap<String, String>;
#[derive(Clone, Copy)]
struct Op(&'static str);
fn routes() -> Router<PgPool> {
    let mut router = Router::new();
    for (method, path, op) in [
        ("get", "/me", "me"),
        ("post", "/sessions", "login"),
        ("post", "/logout", "logout"),
        ("get", "/roles", "roles"),
        ("post", "/roles", "role"),
        ("get", "/grants", "grants"),
        ("post", "/grants", "grant"),
        ("get", "/audit-events", "audit"),
        ("post", "/enrollments", "enroll"),
        ("get", "/hosts", "hosts"),
        ("get", "/hosts/{host}", "host"),
        ("put", "/hosts/{host}/policy", "policy"),
        ("post", "/hosts/{host}/revoke", "revoke"),
        ("get", "/hosts/{host}/instances", "instances"),
        ("post", "/instances/{service}/adoption-preview", "preview"),
        ("post", "/instances/{service}/adoptions", "adopt"),
        ("post", "/hosts/{host}/tasks", "task"),
        ("post", "/hosts/{host}/files", "file"),
        ("get", "/tasks/{task_id}", "result"),
        ("post", "/monitor-ticket", "ticket"),
        ("get", "/metrics", "metrics"),
        ("get", "/incidents", "incidents"),
        ("get", "/usage", "capacity"),
        ("get", "/probe-targets", "probes"),
        ("put", "/probe-targets", "setProbes"),
        ("get", "/channels", "channels"),
        ("put", "/alert-rules", "rules"),
        ("get", "/alert-rules", "ruleList"),
        ("get", "/artifacts", "artifacts"),
        ("post", "/artifacts", "artifact"),
        ("get", "/release-policies", "policies"),
        ("put", "/release-policies", "configure"),
        ("post", "/releases/preview", "plan"),
        ("post", "/releases", "release"),
        ("get", "/releases", "releases"),
        ("get", "/releases/{release_id}", "detail"),
        ("post", "/releases/{release_id}/decisions", "decide"),
        ("post", "/machines", "machine"),
        ("get", "/nodes", "nodes"),
        ("post", "/nodes", "node"),
        ("patch", "/nodes/{node_id}", "editNode"),
        ("get", "/node-groups", "nodeGroups"),
        ("get", "/subscriptions", "subscriptions"),
        ("post", "/subscriptions", "subscription"),
        ("get", "/subscriptions/{sub_id}", "sub"),
        ("patch", "/subscriptions/{sub_id}", "editSub"),
        ("post", "/subscriptions/{sub_id}/rotate-link", "rotate"),
        ("post", "/subscriptions/{sub_id}/reset", "reset"),
        ("get", "/traffic", "traffic"),
    ] {
        let r = match method {
            "get" => get(admin),
            "post" => post(admin),
            "patch" => patch(admin),
            _ => put(admin),
        };
        router = router.route(path, r.layer(Extension(Op(op))));
    }
    router
        .route("/ready", get(ready))
        .route("/agent/register", post(hosts::register))
        .route("/agent/poll", post(hosts::poll))
        .route("/agent/result", post(hosts::receipt))
        .route("/subscribe/{token}", get(subscriptions::download))
        .merge(node::routes())
}
async fn ready(State(pool): State<PgPool>) -> Result<Json<V>> {
    sqlx::query("select 1 from hosts limit 1")
        .execute(&pool)
        .await?;
    Ok(Json(json!({"ready":true})))
}
async fn dispatch(db: Db<'_>, a: &Actor, op: &str, v: &V, h: &HeaderMap) -> Result<V> {
    if !a.scope.is_empty() && !matches!(op, "me" | "artifact" | "detail") {
        return Err(DENY);
    }
    match op {
        "me" | "login" | "logout" | "roles" | "role" | "grant" | "grants" | "audit" => {
            auth::admin(db, a, op, v, bearer(h)?).await
        }
        "artifact" | "artifacts" | "configure" | "policies" | "plan" | "release" | "releases"
        | "detail" | "decide" => release::manage(db, a, op, v).await,
        "machine" | "node" | "editNode" | "nodes" | "nodeGroups" | "subscription"
        | "subscriptions" | "editSub" | "sub" | "rotate" | "reset" | "traffic" => {
            subscriptions::manage(db, a, op, v).await
        }
        "probes" | "setProbes" | "channels" | "ticket" | "metrics" | "incidents" | "rules"
        | "ruleList" | "capacity" => archive::manage(db, a, op, v).await,
        _ => hosts::manage(db, a, op, v).await,
    }
}
async fn admin(
    State(pool): State<PgPool>,
    Extension(Op(op)): Extension<Op>,
    Path(path): Path<Params>,
    Query(query): Query<Params>,
    h: HeaderMap,
    body: Bytes,
) -> Result<Response> {
    let mut v = if body.is_empty() {
        json!({})
    } else {
        serde_json::from_slice(&body).map_err(|_| BAD)?
    };
    ensure(v.is_object(), BAD)?;
    for (k, s) in query.into_iter().chain(path) {
        v[&k] = if matches!(
            k.as_str(),
            "task_id"
                | "release_id"
                | "sub_id"
                | "node_id"
                | "before"
                | "from"
                | "until"
                | "subscription"
                | "node"
        ) {
            json!(s.parse::<i64>().map_err(|_| BAD)?)
        } else {
            json!(s)
        }
    }
    let rid = uuid::Uuid::new_v4().to_string();
    let mut tx = pool.begin().await?;
    let actor = auth::identify(&mut tx, &h).await;
    let name = actor.as_ref().map_or("anonymous", |a| &a.name).to_string();
    let r = match actor {
        Ok(a) => dispatch(&mut tx, &a, op, &v, &h).await,
        Err(e) => Err(e),
    };
    let status = r.as_ref().map_or_else(|e| e.0.as_u16(), |_| 200);
    let mut target = [
        "host",
        "service",
        "name",
        "task_id",
        "release_id",
        "sub_id",
        "node_id",
        "path",
    ]
    .iter()
    .filter_map(|k| v.get(k))
    .filter_map(|x| {
        x.as_i64()
            .map(|i| i.to_string())
            .or_else(|| x.as_str().filter(|s| id(s)).map(str::to_string))
    })
    .collect::<Vec<_>>()
    .join("/");
    if matches!(op, "file" | "task")
        && let Some(path) = v["args"]["path"].as_str().filter(|s| id(s))
    {
        target.push('/');
        target.push_str(path);
    }
    let audit = sqlx::query(
        "insert into audit(actor,action,target,result,request_id) values($1,$2,$3,$4,$5)",
    )
    .bind(name)
    .bind(op)
    .bind(target)
    .bind(i32::from(status))
    .bind(&rid);
    if r.is_ok() {
        audit.execute(&mut *tx).await?;
        tx.commit().await?
    } else {
        tx.rollback().await?;
        audit.execute(&pool).await?;
    }
    let mut out = match r {
        Ok(v) => Json(v).into_response(),
        Err(e) => e.into_response(),
    };
    out.headers_mut()
        .insert("x-request-id", rid.parse().unwrap());
    Ok(out)
}
#[tokio::main]
async fn main() -> anyhow::Result<()> {
    let pool = sqlx::postgres::PgPoolOptions::new()
        .max_connections(setting("DB_POOL", 16).min(128) as u32)
        .acquire_timeout(Duration::from_secs(4))
        .connect(&env::var("DATABASE_URL")?)
        .await?;
    if env::args().nth(1).as_deref() == Some("migrate") {
        sqlx::migrate!().run(&pool).await?;
        let key = env::var("BOOTSTRAP_KEY")?;
        anyhow::ensure!(key.len() >= 32 && key.len() <= 256, "bootstrap key length");
        sqlx::query("insert into roles values('root','{admin}','{}') on conflict do nothing")
            .execute(&pool)
            .await?;
        sqlx::query("insert into principals(name,role,secret) values('admin','root',$1) on conflict do nothing").bind(hash(key)).execute(&pool).await?;
        return Ok(());
    }
    let origin: HeaderValue = env::var("CONSOLE_ORIGIN")?.parse()?;
    let url = reqwest::Url::parse(origin.to_str()?)?;
    anyhow::ensure!(
        url.origin().ascii_serialization() == origin.to_str()?
            && (url.scheme() == "https"
                || url.scheme() == "http"
                    && matches!(url.host_str(), Some("127.0.0.1" | "localhost" | "[::1]"))),
        "CONSOLE_ORIGIN must be an HTTPS origin or local loopback"
    );
    let cors = CorsLayer::new()
        .allow_origin(origin.clone())
        .allow_methods([Method::POST, Method::GET, Method::PUT, Method::PATCH])
        .allow_headers([header::AUTHORIZATION, header::CONTENT_TYPE]);
    tokio::spawn(archive::run(pool.clone()));
    let limit = std::sync::Arc::new(tokio::sync::Semaphore::new(
        setting("MAX_REQUESTS", 96) as usize
    ));
    let app = routes()
        .with_state(pool)
        .layer(DefaultBodyLimit::max(512 * 1024))
        .layer(cors)
        .layer(TimeoutLayer::with_status_code(
            StatusCode::REQUEST_TIMEOUT,
            Duration::from_secs(15),
        ))
        .layer(middleware::from_fn(
            move |req: axum::extract::Request, next: Next| {
                let origin = origin.clone();
                let limit = limit.clone();
                async move {
                    if req
                        .headers()
                        .get(header::ORIGIN)
                        .is_some_and(|s| s != origin)
                    {
                        return DENY.into_response();
                    }
                    let Ok(_permit) = limit.try_acquire() else {
                        return DOWN.into_response();
                    };
                    let mut res = next.run(req).await;
                    res.headers_mut().insert(
                        header::CACHE_CONTROL,
                        HeaderValue::from_static("private, no-store"),
                    );
                    res.headers_mut().insert(
                        "x-content-type-options",
                        HeaderValue::from_static("nosniff"),
                    );
                    res
                }
            },
        ));
    let listener =
        tokio::net::TcpListener::bind(env::var("BIND").unwrap_or("127.0.0.1:8080".into())).await?;
    println!("Hub ready on {}", listener.local_addr()?);
    axum::serve(listener, app).await?;
    Ok(())
}
