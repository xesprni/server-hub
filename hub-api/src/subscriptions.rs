use crate::{auth::Actor, formats};
use axum::{
    extract::{Path, Query, State},
    http::HeaderMap,
    response::{IntoResponse, Response},
};
use hub_api::*;
fn address(v: &V) -> Result<&str> {
    let s = string(v, "address")?;
    ensure(
        s.len() <= 253
            && s.split('.').all(|p| {
                !p.is_empty()
                    && p.len() <= 63
                    && p.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
            }),
        BAD,
    )?;
    Ok(s)
}
async fn subscription(db: Db<'_>, v: &V, edit: bool) -> Result<V> {
    let existing = if edit {
        sqlx::query_scalar::<_, V>(
            "select to_jsonb(s)-'credential'-'token' from subscriptions s where id=$1 for update",
        )
        .bind(num(v, "sub_id")?)
        .fetch_one(&mut *db)
        .await?
    } else {
        json!({"period":0,"expires":0,"quota":0,"groups":[],"nodes":[],"enabled":true})
    };
    let mut data = existing;
    data.as_object_mut()
        .unwrap()
        .extend(v.as_object().unwrap().clone());
    let name = string(&data, "name")?;
    let nodes: Vec<i64> = serde_json::from_value(data["nodes"].clone()).map_err(|_| BAD)?;
    ensure(nodes.len() <= 500 && nodes.iter().all(|n| *n > 0), BAD)?;
    let count: i64 = sqlx::query_scalar("select count(*) from nodes where id=any($1)")
        .bind(&nodes)
        .fetch_one(&mut *db)
        .await?;
    ensure(count == nodes.len() as i64, BAD)?;
    let groups = names(&data, "groups")?;
    let token = token();
    let credential = uuid::Uuid::new_v4().to_string();
    let period = num(&data, "period")?;
    ensure(period == 0 || period >= 60, BAD)?;
    let id = if edit {
        num(v, "sub_id")?
    } else {
        sqlx::query_scalar("select nextval('subscriptions_id_seq')")
            .fetch_one(&mut *db)
            .await?
    };
    sqlx::query("insert into
             subscriptions(id,name,token,credential,enabled,expires,quota,period,since,nodes,groups,changed)
             values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$9) on conflict(id) do update set
             name=$2,enabled=$5,expires=$6,quota=$7,period=$8,nodes=$10,groups=$11,changed=$9")

.bind(id)
.bind(name)
.bind(hash(&token))
.bind(credential)
.bind(data["enabled"].as_bool().ok_or(BAD)?)
.bind(num(&data,"expires")?)
.bind(num(&data,"quota")?)
.bind(period)
.bind(now())
.bind(nodes)
.bind(groups).execute(db).await?;
    Ok(if edit {
        json!({"id":id})
    } else {
        json!({"id":id,"link":format!("/subscribe/{token}")})
    })
}
pub async fn manage(db: Db<'_>, a: &Actor, op: &str, v: &V) -> Result<V> {
    a.require(match op {
        "machine" | "node" | "nodes" | "editNode" | "nodeGroups" => "nodes",
        "traffic" => "traffic",
        "reset" => "reset",
        "rotate" | "credential" => "rotate",
        _ => "subscriptions",
    })?;
    match op {
        "machine" => {
            let s = token();
            let id: i64 =
                sqlx::query_scalar("insert into machines(secret) values($1) returning id")
                    .bind(hash(&s))
                    .fetch_one(db)
                    .await?;
            Ok(json!({"id":id,"key":s}))
        }
        "nodes" => {
            rows(
                sqlx::query("select to_jsonb(n)-'secret'-'applied_ids' ||
             jsonb_build_object('protocol','shadowsocks','online',coalesce(seen>$1,false)) from nodes n
             where n.host is null or $2 or ($3 and exists(select 1 from hosts h where h.id=n.host and h.grp=any($4)))
             order by id limit 500").bind(now() - setting("NODE_OFFLINE_SECONDS", 180)).bind(a.can("admin")).bind(a.can("hosts")).bind(&a.groups),
                db,
            )
            .await
        }
        "nodeGroups" => rows(sqlx::query("select to_jsonb(n.grp) from nodes n where n.host is null or $1 or ($2 and exists(select 1 from hosts h where h.id=n.host and h.grp=any($3))) group by n.grp order by n.grp limit 500").bind(a.can("admin")).bind(a.can("hosts")).bind(&a.groups), db).await,
        "node" | "editNode" => {
            if op == "editNode" {
                let prior: Option<String> =
                    sqlx::query_scalar("select host from nodes where id=$1 for update")
                        .bind(num(v, "node_id")?)
                        .fetch_one(&mut *db)
                        .await?;
                if let Some(host) = prior {
                    crate::hosts::check(db, a, &host, "hosts").await?;
                }
            }
            let mut n = if op == "editNode" {
                sqlx::query_scalar::<_, V>("select to_jsonb(n)-'secret' from nodes n where id=$1 for update")
                    .bind(num(v, "node_id")?)
                    .fetch_one(&mut *db)
                    .await?
            } else {
                json!({"enabled":true,"routes":[]})
            };
            n.as_object_mut()
                .unwrap()
                .extend(v.as_object().unwrap().clone());
            let s = token();
            let port = num(&n, "port")?;
            ensure((1..=65535).contains(&port) && n["routes"].as_array().is_some_and(|list|list.len()<=64), BAD)?;
            if let Some(value)=v.get("machine"){ensure(value.is_null()||value.as_i64().is_some_and(|id|id>0),BAD)?;}
            for k in ["host","service"]{ensure(n[k].is_null()||n[k].as_str().is_some_and(id),BAD)?;}
            let host = n["host"].as_str();
            let service = n["service"].as_str();
            if let Some(host) = host {
                crate::hosts::check(db, a, host, "hosts").await?;
                crate::hosts::managed(db, host, service.ok_or(BAD)?).await?;
            } else {
                ensure(service.is_none(), BAD)?;
            }
            let id = if op == "editNode" {
                num(v, "node_id")?
            } else {
                sqlx::query_scalar("select nextval('nodes_id_seq')")
                    .fetch_one(&mut *db)
                    .await?
            };
            sqlx::query("insert into
             nodes(id,name,address,port,grp,enabled,secret,machine,host,service,routes,ready,release_floor)
             values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$9::text is null,(select coalesce(max(id),0) from releases)) on conflict(id) do update set
             name=$2,address=$3,port=$4,grp=$5,enabled=$6,machine=$8,host=$9,service=$10,routes=$11,release_floor=case when nodes.host is distinct from $9 or nodes.service is distinct from $10 or nodes.port<>$4 or nodes.address<>$3 then excluded.release_floor else nodes.release_floor end,ready=case
             when nodes.host is distinct from $9 or nodes.service is distinct from $10 or nodes.port<>$4
             or nodes.address<>$3 then $9::text is null else nodes.ready end")
                .bind(id)
                .bind(key(&n, "name")?)
                .bind(address(&n)?)
                .bind(port as i32)
                .bind(key(&n, "grp")?)
                .bind(n["enabled"].as_bool().ok_or(BAD)?)
                .bind(hash(&s))
                .bind(n["machine"].as_i64())
                .bind(host)
                .bind(service)
                .bind(&n["routes"])
                .execute(db)
                .await?;
            Ok(if op == "node" {
                json!({"id":id,"key":s})
            } else {
                json!({"id":id})
            })
        }
        "subscriptions" | "sub" => {
            let mut data = rows(sqlx::query("select to_jsonb(b)-'token'-'credential'||jsonb_build_object('over_quota',b.quota>0 and
             b.up+b.down>=b.quota,'pending',array(select n.id from nodes n where (n.id=any(b.nodes) or
             n.grp=any(b.groups) or b.id=any(n.applied_ids)) and
             (n.ack_at is null or n.ack_at<$2 or n.ack_at<b.changed or
              (b.id=any(n.applied_ids)) is distinct from (b.active and n.enabled and n.ready and (n.id=any(b.nodes) or n.grp=any(b.groups)))))) from balances b where ($1::bigint is null or
             id=$1) order by id desc limit 500").bind(v["sub_id"].as_i64()).bind(now()-setting("NODE_OFFLINE_SECONDS",180)), db).await?;
            if !a.can("traffic"){for item in data.as_array_mut().ok_or(DOWN)?{
                let obj=item.as_object_mut().ok_or(DOWN)?;obj.remove("up");obj.remove("down");
            }}
            if op == "sub" {
                ensure(!data[0].is_null(), MISSING)?;
                Ok(data[0].clone())
            } else {
                Ok(data)
            }
        }
        "subscription" | "editSub" => subscription(db, v, op == "editSub").await,
        "credential"=>{
          sqlx::query("update subscriptions set credential=$2,changed=$3 where id=$1 returning id")
          .bind(num(v,"sub_id")?).bind(uuid::Uuid::new_v4().to_string()).bind(now()).fetch_one(db).await?;
          Ok(json!({"ok":true,"sync":"pending"}))
        }
        "rotate" => {
            let s = token();
            sqlx::query("update subscriptions set token=$1 where id=$2 returning id")
                .bind(hash(&s))
                .bind(num(v, "sub_id")?)
                .fetch_one(db)
                .await?;
            Ok(json!({"link":format!("/subscribe/{s}")}))
        }
        "reset" => {
            let id = num(v, "sub_id")?;
            sqlx::query("select id from subscriptions where id=$1 for update")
                .bind(id)
                .fetch_one(&mut *db)
                .await?;
            sqlx::query("insert into resets(subscription,actor,at,previous) select id,$2,$3,up+down from balances
             where id=$1")
                .bind(id)
                .bind(&a.name)
                .bind(now())
                .execute(&mut *db)
                .await?;
            sqlx::query("update subscriptions set since=$2,changed=$2,reset_report=(select coalesce(max(id),0) from
             reports) where id=$1").bind(id).bind(now()).execute(db).await?;
            Ok(json!({"ok":true}))
        }
        "traffic" => {
            rows(
                sqlx::query("select to_jsonb(t) from (select subscription,node,sum(up) up,sum(down) down,sum(up+down)
             total,count(*) reports,count(*) filter(where event is null) unkeyed from usage join reports
             on reports.id=report where ($1::bigint is null or subscription=$1) and ($2::bigint is null
             or node=$2) and at>=$3 and at<$4 group by subscription,node order by subscription,node
             limit 1000)t")
                    .bind(v["subscription"].as_i64())
                    .bind(v["node"].as_i64())
                    .bind(v["from"].as_i64().unwrap_or(0))
                    .bind(v["until"].as_i64().unwrap_or(i64::MAX)),
                db,
            )
            .await
        }
        _ => Err(BAD),
    }
}
pub async fn download(
    State(pool): State<PgPool>,
    Path(token): Path<String>,
    Query(q): Query<crate::Params>,
    h: HeaderMap,
) -> Result<Response> {
    let r = sqlx::query(
        "select b.*, (select
             jsonb_agg(jsonb_build_object('id',n.id,'name',n.name,'address',n.address,'port',n.port) order by
             n.id) from entitlements e join nodes n on e.node=n.id where e.subscription=b.id and
             ($2::text is null or n.grp=$2)) ns from balances b where token=$1 and active",
    )
    .bind(hash(token))
    .bind(q.get("group"))
    .fetch_optional(&pool)
    .await?
    .ok_or(MISSING)?;
    let ns = r.get::<Option<V>, _>("ns").ok_or(MISSING)?;
    let ua = h
        .get("user-agent")
        .and_then(|s| s.to_str().ok())
        .unwrap_or("");
    let fmt = q
        .get("format")
        .map(|s| s.to_lowercase())
        .unwrap_or_else(|| formats::detect(ua).into());
    let used = r.get::<i64, _>("up").saturating_add(r.get("down"));
    let quota = r.get::<i64, _>("quota");
    let config = formats::render(
        &fmt,
        ns.as_array().ok_or(BAD)?,
        r.get("credential"),
        used,
        quota,
    )?;
    let meta = format!(
        "upload={}; download={}; total={}; expire={}",
        r.get::<i64, _>("up"),
        r.get::<i64, _>("down"),
        r.get::<i64, _>("quota"),
        r.get::<i64, _>("expires")
    );
    Ok((
        [
            ("subscription-userinfo", meta),
            ("etag", format!("\"{}\"", hash(&config))),
        ],
        config,
    )
        .into_response())
}
