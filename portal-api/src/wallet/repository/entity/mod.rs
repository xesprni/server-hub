pub(super) mod journal_lines;
pub(super) mod wallet_accounts;
pub(super) mod wallet_ledger;
use sea_orm::EntityName;
pub(super) fn names() -> Vec<&'static str> {
    vec![
        journal_lines::Entity.table_name(),
        wallet_accounts::Entity.table_name(),
        wallet_ledger::Entity.table_name(),
    ]
}
