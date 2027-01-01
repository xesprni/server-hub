pub(super) mod payment_channels;
pub(super) mod payment_exceptions;
pub(super) mod payment_intents;
pub(super) mod payment_webhook_events;
pub(super) mod receipts;
pub(super) mod refunds;
pub(super) mod resolutions;
pub(super) mod test_receipts;
pub(super) mod wise_reviews;
use sea_orm::EntityName;
pub(super) fn names() -> Vec<&'static str> {
    vec![
        payment_channels::Entity.table_name(),
        payment_exceptions::Entity.table_name(),
        payment_intents::Entity.table_name(),
        payment_webhook_events::Entity.table_name(),
        receipts::Entity.table_name(),
        refunds::Entity.table_name(),
        resolutions::Entity.table_name(),
        test_receipts::Entity.table_name(),
        wise_reviews::Entity.table_name(),
    ]
}
