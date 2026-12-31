mod routes;
use crate::config::setting;
use crate::hosts;
use crate::{
    domain::*,
    repository::Tx,
    service::{Action, Command},
};
pub(crate) use routes::routes;
pub(crate) use service::{
    advance,
    recovery::{allowed, current, observed},
    valid,
};
mod service;
struct Releases;
impl Action for Releases {
    fn scoped(op: &str) -> bool {
        matches!(op, "artifact" | "detail")
    }
    fn idempotent(op: &str) -> bool {
        matches!(op, "release" | "decide" | "nodeDeploy")
    }
    fn validate(op: &str, v: &V) -> Result<()> {
        if op == "artifact" {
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
        }
        if op == "configure" {
            ensure(
                v.as_object().is_some_and(|o| {
                    o.keys().all(|k| {
                        matches!(
                            k.as_str(),
                            "service"
                                | "environment"
                                | "hosts"
                                | "mode"
                                | "strategy"
                                | "grace"
                                | "timeout"
                        )
                    })
                }),
                BAD,
            )?;
        }
        Ok(())
    }
    async fn run(tx: &Tx, a: &Actor, cmd: &Command<'_>) -> Result<V> {
        let op = cmd.operation;
        let v = cmd.body;
        service::manage(tx, a, op, v).await
    }
}

#[test]
fn reject_unknown_artifact_fields() {
    assert!(Releases::validate("artifact", &json!({"password":"secret"})).is_err());
}

mod domain;
use domain::rollout;
use domain::{Asset, Policy, Release};
mod interruption;
pub(crate) use interruption::{dispatch_failed, expire_deployments, uncertain};
mod repository;
pub(crate) trait ReleaseLedger {
    async fn release_floor(&self) -> Result<i64>;
}

use crate::{
    accounts::Principals,
    hosts::{Fleet, InstanceLocks, Inventory},
    registry::NodeCatalog,
    tasks::{Job, Queue, Task, WriteFence},
};
