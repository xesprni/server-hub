use crate::{database_error, history, privileges};
use anyhow::{Result, ensure};
use sqlx::PgConnection;

// Explicit adoption list for pre-owner Hub databases. Nothing outside the
// managed relations is reassigned, even when the installer also owns it.
pub(super) const HUB: &str =
    "_sqlx_migrations roles principals sessions audit hosts instances policies
 artifacts releases locks tasks machines nodes subscriptions reports usage resets metric_1h
 archive_cursors incidents quota_events file_transfers transfer_steps upgrades monitor_settings
 command_keys live_events display_grants routing_sources routing_versions routing_files
 routing_history routing_plans routing_links billing_window balances entitlements
 node_groups node_group_members node_group_roster subscription_profiles routing_drafts routing_revisions subscription_resyncs";
const PORTAL: &str = "_sqlx_migrations brand_versions publications live_site operations currencies
 products plans skus checkout_policy live_catalog customers sessions challenges recovery_codes
 security_events rate_limits customer_directory session_control commerce_policy cart_items
 wallet_accounts payment_channels orders order_items payment_intents payment_webhook_events
 receipts wallet_ledger journal_lines customer_services fulfillment_jobs refunds wise_reviews
 shop_requests shop_events test_receipts payment_exceptions live_methods resolutions
 announcements inbox_items suspended_services announcement_reads";

pub(super) async fn catalog(db: &mut PgConnection) -> Result<String> {
    sqlx::query_scalar(include_str!("../sql/catalog.sql"))
        .fetch_one(db)
        .await
        .map_err(|e| database_error("catalog fingerprint", e))
}

pub(super) async fn current(db: &mut PgConnection, counts: (i64, i64)) -> Result<bool> {
    // Protect a previously verified prefix against loss of its tail, even
    // when that last migration could be run a second time without SQL errors.
    let exists: Option<bool> = sqlx::query_scalar(
        "SELECT r.rolsuper AND NOT EXISTS (
            SELECT FROM pg_class c JOIN pg_roles owner ON c.relowner=owner.oid
            WHERE c.relnamespace=n.oid AND NOT owner.rolsuper)
         FROM pg_namespace n JOIN pg_roles r ON n.nspowner=r.oid
         WHERE n.nspname='hub_bootstrap'",
    )
    .fetch_optional(&mut *db)
    .await
    .map_err(|e| database_error("bootstrap namespace", e))?;
    let Some(trusted) = exists else {
        return Ok(false);
    };
    ensure!(trusted, "untrusted bootstrap metadata owner");
    let (policy, fingerprint, hub, portal): (String, String, i64, i64) = sqlx::query_as(
        "SELECT policy,catalog,hub_count,portal_count FROM hub_bootstrap.state WHERE singleton",
    )
    .fetch_one(&mut *db)
    .await
    .map_err(|e| database_error("bootstrap state", e))?;
    ensure!(
        counts == (hub, portal),
        "migration history differs from last successful bootstrap"
    );
    if counts != history::expected() || policy != privileges::policy() {
        return Ok(false);
    }
    let safe: bool = sqlx::query_scalar(include_str!("../sql/safe.sql"))
        .fetch_one(&mut *db)
        .await
        .map_err(|e| database_error("role verification", e))?;
    Ok(safe && fingerprint == catalog(db).await?)
}

pub(super) async fn complete(db: &mut PgConnection, tables: &[&str]) -> Result<()> {
    history::verify(db).await?;
    ensure!(
        current(db, history::expected()).await?,
        "unsafe roles, incomplete database or changed catalog permissions"
    );
    for (schema, owner, objects, extra) in [
        ("public", "hub_owner", HUB, &[][..]),
        ("portal", "portal_owner", PORTAL, tables),
    ] {
        let names: Vec<_> = objects
            .split_whitespace()
            .chain(extra.iter().copied())
            .collect();
        let valid: bool = sqlx::query_scalar(
            "SELECT NOT EXISTS (SELECT FROM unnest($1::text[]) t WHERE NOT EXISTS (
             SELECT FROM pg_class WHERE relnamespace=$2::regnamespace AND relname=t
             AND relowner=$3::regrole AND relkind IN ('r','v')))",
        )
        .bind(names)
        .bind(schema)
        .bind(owner)
        .fetch_one(&mut *db)
        .await
        .map_err(|e| database_error("managed object verification", e))?;
        ensure!(valid, "incomplete {schema} schema or incorrect owner");
    }
    Ok(())
}
