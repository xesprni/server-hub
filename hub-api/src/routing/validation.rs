//! Build the same access-scoped input on both sides of the compute phase.
//! The second read runs under the mutation lock for writes. No graph work
//! or asynchronous task joins occur while that lock is held.
use super::*;
use domain::{Plan, Source, Spec, proxy};
use std::collections::BTreeSet;

pub(super) struct Input {
    stamp: String,
    previous: Spec,
    next: Spec,
    disabled: BTreeSet<String>,
    before: Option<Vec<V>>,
    pool: Option<Vec<V>>,
    check: bool,
    preview: bool,
    confirmed: bool,
}

pub(super) struct Checked {
    pub stamp: String,
    pub nodes: Vec<V>,
    pub graph: Option<proxy::Resolution>,
    pub matches: V,
    pub issue: Option<&'static str>,
}

pub(super) fn graph_only(op: &str, v: &V, p: &Plan) -> bool {
    op == "routingDiff"
        && (v["policyChange"] == true
            || (p.spec.policy.is_some()
                && p.spec.profile.is_none()
                && p.spec.distribution.is_none()))
}

pub(super) fn revision(v: &V, current: &Plan, draft: &V) -> Result<()> {
    ensure(
        v["revision"] == current.revision
            && v["draft_revision"].as_i64().unwrap_or(0) == draft["revision"].as_i64().unwrap_or(0)
            && v.get("draftUpdatedAt")
                .is_none_or(|t| *t == draft["updated_at"]),
        CONFLICT,
    )
}

pub(super) async fn capture(
    tx: &Tx,
    a: &Actor,
    op: &str,
    v: &V,
    p: &Plan,
    sources: &[Source],
) -> Result<Input> {
    a.require("routing")?;
    let active = tx.routing_plan(p.id, false).await?;
    a.group(&active.group)?;
    ensure(
        active.group == p.group && active.spec.client == p.spec.client,
        BAD,
    )?;
    let preview = op == "routingDiff";
    let direct = op == "routingEdit";
    let policy = !direct && v["policyChange"] == true;
    // Live edits and explicit standalone diffs never consume the Studio draft.
    let draft = if direct
        || (preview && !policy && (v.get("spec").is_some() || v.get("version").is_some()))
    {
        V::Null
    } else {
        tx.draft_record(p.id).await?
    };
    if direct {
        ensure(v["revision"] == active.revision, CONFLICT)?;
    } else if op == "routingDraft" || policy {
        revision(v, &active, &draft)?;
    }
    let previous = if direct || draft.is_null() || (preview && !policy) {
        active.clone()
    } else {
        ensure(draft["body"]["revision"] == active.revision, CONFLICT)?;
        plans::parse(a, &draft["body"])?
    };
    ensure(previous.group == p.group, DENY)?;
    let disabled = proxy::transition::disabling(&previous.spec, &p.spec);
    let clear = op == "routingDraft" && v["undoToPublished"] == true;
    if clear {
        ensure(
            !draft.is_null()
                && v["draftUpdatedAt"] == draft["updated_at"]
                && json!(p) == json!(active),
            CONFLICT,
        )?;
    }
    let restore_legacy = op == "routingDraft"
        && p.spec.proxy_groups.is_none()
        && previous.spec.proxy_groups.is_some()
        && v["draftUpdatedAt"] == draft["updated_at"]
        && draft["body"]["legacySnapshot"] == hash(json!(p).to_string());
    let check = !clear && !restore_legacy && (policy || (!preview && !disabled.is_empty()));
    if check {
        ensure(
            direct
                || a.unrestricted()
                || (previous.spec.group_subscription.is_none()
                    && p.spec.group_subscription.is_none()),
            DENY,
        )?;
        studio::validate_groups(tx, a, &previous).await?;
        studio::validate_groups(tx, a, p).await?;
    }
    let pool = if preview || check {
        studio::nodes(tx, a, p).await?
    } else {
        None
    };
    let changed_scope = check
        && !disabled.is_empty()
        && (previous.spec.group_subscription != p.spec.group_subscription
            || previous.spec.node_group_ids != p.spec.node_group_ids);
    let before = if changed_scope {
        studio::nodes(tx, a, &previous).await?
    } else {
        None
    };
    let stamp = hash(
        json!([
            if policy { "policy" } else { op },
            a.name,
            a.role,
            a.perms,
            a.groups,
            a.menus,
            a.scope,
            active,
            draft,
            review::key(p, sources),
            outlets::stamp(pool.as_deref()),
            outlets::stamp(before.as_deref()),
            v["confirmDirect"] == true,
            check,
            clear
        ])
        .to_string(),
    );
    if op == "routingDraft"
        && let Some(proof) = v.get("policyStamp")
    {
        ensure(*proof == stamp, CONFLICT)?;
    }
    Ok(Input {
        stamp,
        previous: previous.spec,
        next: p.spec.clone(),
        disabled,
        before,
        pool,
        check,
        preview,
        confirmed: v["confirmDirect"] == true,
    })
}

impl Input {
    pub(super) async fn compute(self) -> Result<Checked> {
        tokio::task::spawn_blocking(move || {
            let pool = self.pool.as_deref();
            let mut outcome = Checked {
                stamp: self.stamp,
                nodes: vec![],
                graph: None,
                matches: V::Null,
                issue: None,
            };
            if self.check
                && let Err(e) = proxy::transition::check(
                    &self.previous,
                    &self.next,
                    &self.disabled,
                    self.before.as_deref().or(pool),
                    pool,
                    self.confirmed,
                )
            {
                if !self.preview || e.0 != Failure::Conflict {
                    return Err(e);
                }
                outcome.issue = Some(e.1);
            }
            if self.preview && self.next.proxy_groups.is_some() {
                let mut graph = proxy::resolve(&self.next, pool.filter(|ns| !ns.is_empty()))?;
                // Only the policy preflight may reuse the transition's vacancy allowance.
                if self.check && outcome.issue.is_none() {
                    graph.errors.retain(|err| {
                        !proxy::transition::vacant(&self.previous, &self.next, pool, err)
                    });
                    graph.structure_valid = graph.errors.is_empty();
                }
                outcome.graph = Some(graph);
                outcome.matches = proxy::transition::matches(&self.next, pool)?;
            }
            Ok(outcome)
        })
        .await
        .map_err(|_| DOWN)?
    }
}

pub(super) async fn verify(
    tx: &Tx,
    a: &Actor,
    op: &str,
    v: &V,
    p: &Plan,
    sources: &[Source],
) -> Result<Checked> {
    let input = capture(tx, a, op, v, p, sources).await?;
    prepare::WORK.with(|stage| {
        let mut checked = stage.validation.take().ok_or(CONFLICT)?;
        ensure(checked.stamp == input.stamp, CONFLICT)?;
        checked.nodes = input.pool.unwrap_or_default();
        Ok(checked)
    })
}
