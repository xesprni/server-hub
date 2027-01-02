mod activation;
mod coverage;
mod delivery;
mod diagnostics;
mod domain;
mod download;
mod subscriptions;
use subscriptions::Desk;
mod integration;
mod outlets;
mod plans;
mod prepare;
mod publication;
mod repository;
mod review;
mod rights;
mod routes;
mod service;
mod sources;
mod studio;
mod sync;
use crate::{
    accounts::Principals,
    domain::*,
    repository::Tx,
    service::{Action, Command, Hub},
};
pub(crate) use routes::routes;
struct Routing;
impl Action for Routing {
    fn issued(op: &str) -> Option<&'static str> {
        matches!(op, "routingIssue" | "routingRotate").then_some("link")
    }
    async fn execute(hub: &Hub, cmd: Command<'_>) -> Result<V> {
        let sync = matches!(cmd.operation, "sourceSync" | "sourceValidate");
        // A sync wave can advance a version between staging and the list
        // snapshot. Reauthorize and restage only reads. Never retry a write.
        let mut retries = if matches!(cmd.operation, "routingPlans" | "routingLinks") {
            3
        } else {
            0
        };
        let output = loop {
            let work = match prepare::stage(hub, &cmd).await {
                Ok(work) => work,
                Err(e) => prepare::Stage {
                    failure: Some(e),
                    ..Default::default()
                },
            };
            let r = prepare::WORK
                .scope(work, hub.execute::<Self>(Command { ..cmd }))
                .await;
            if matches!(&r,Err(e) if *e==CONFLICT) && retries > 0 {
                retries -= 1;
                continue;
            }
            break r?;
        };
        if sync && output["started"] == true {
            tokio::spawn(hub.clone().routing_fetch(output.clone()));
        }
        Ok(output)
    }
    async fn run(tx: &Tx, a: &Actor, cmd: &Command<'_>) -> Result<V> {
        ensure(
            a.can("routing") || a.can("routing-read") || a.can("routing-sources"),
            DENY,
        )?;
        let op = cmd.operation;
        let v = cmd.body;
        if let Some(e) = prepare::WORK.with(|work| work.failure) {
            return if op == "routingPreview" {
                diagnostics::failure(e, v)
            } else {
                Err(e)
            };
        }
        if matches!(
            op,
            "routingDraft"
                | "routingHistory"
                | "routingDiff"
                | "routingSimulate"
                | "routingPublish"
                | "routingRollback"
        ) {
            return studio::run(tx, a, op, v).await;
        }
        match op {
            "sources" | "sourceValidation" | "sourceHistory" | "sourceDiff" | "routingCatalog"
            | "routingFiles" => sources::read(tx, a, op, v).await,
            "sourceValidate" | "sourceCreate" | "sourceSync" | "sourceEdit" | "sourceRollback"
            | "sourceDelete" | "sourceImpact" => sources::write(tx, a, op, v).await,
            "routingDefinitions" if v.get("client").is_some() => {
                let c = key(v, "client")?;
                ensure(matches!(c, "mihomo" | "shadowrocket"), BAD)?;
                Ok(domain::proxy::capabilities(c == "mihomo"))
            }
            "routingDefinitions" => Ok(json!([])),
            "routingImport" => {
                a.require("routing")?;
                let group = key(v, "group")?.to_owned();
                a.group(&group)?;
                let mut spec = domain::package::read(v)?;
                spec.import_receipt = review::package(&spec, &group)?;
                let plan = domain::Plan {
                    reviewer: String::new(),
                    id: 0,
                    revision: 0,
                    group,
                    name: "import".into(),
                    enabled: true,
                    spec,
                };
                let sources = plans::resolve_sources(tx, a, &plan).await?;
                if plan.spec.policy.is_some() {
                    for s in sources {
                        ensure(
                            s.origin.adapter
                                == if Some(s.id) == plan.spec.project_source {
                                    "v2fly"
                                } else {
                                    "meta"
                                },
                            BAD,
                        )?;
                    }
                }
                Ok(json!(plan.spec))
            }
            "routingEligible" => plans::eligible(tx, a, v).await,
            "routingPlans" => plans::list(tx, a).await,
            "routingLinks" => service::list(tx, a).await,
            "routingPreview" => diagnostics::preview(tx, a, v).await,
            _ => {
                a.require("routing")?;
                tx.serialize("routing:mutations").await?;
                match op {
                    "routingDelete" => plans::remove(tx, a, v).await,
                    "routingCreate" | "routingEdit" => {
                        plans::edit(tx, a, v, op == "routingEdit").await
                    }
                    "routingIssue" | "routingRotate" | "routingToggle" => {
                        service::change(tx, a, op, v).await
                    }
                    _ => Err(MISSING),
                }
            }
        }
    }
}

mod notices;
mod observations;
mod offers;
pub(crate) use offers::{sale_options, sale_revision};
