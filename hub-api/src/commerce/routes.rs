use crate::{controller::admin, service::Hub};
pub(crate) fn routes() -> axum::Router<Hub> {
    admin::<super::Commerce>(&[
        ("get", "/commerce/orders", "commerce.orders.read"),
        (
            "get",
            "/commerce/orders/{resource}",
            "commerce.orders.detail",
        ),
        (
            "post",
            "/commerce/orders/{resource}/retry",
            "commerce.orders.retry",
        ),
        (
            "post",
            "/commerce/orders/{resource}/refund",
            "commerce.orders.refund",
        ),
        (
            "post",
            "/commerce/orders/{resource}/propose",
            "commerce.orders.propose",
        ),
        (
            "post",
            "/commerce/orders/{resource}/approve",
            "commerce.orders.approve",
        ),
        (
            "post",
            "/commerce/orders/{resource}/reject",
            "commerce.orders.reject",
        ),
        ("get", "/commerce/wise", "commerce.wise.read"),
        (
            "get",
            "/commerce/wise/unmatched",
            "commerce.wise.unmatched.read",
        ),
        (
            "post",
            "/commerce/wise/{resource}/propose",
            "commerce.wise.propose",
        ),
        (
            "post",
            "/commerce/wise/{resource}/approve",
            "commerce.wise.approve",
        ),
        (
            "post",
            "/commerce/wise/{resource}/reject",
            "commerce.wise.reject",
        ),
        (
            "post",
            "/commerce/customers/{resource}/adjust",
            "commerce.wallet.adjust",
        ),
        ("get", "/commerce/channels", "commerce.channels.read"),
        ("post", "/commerce/channels", "commerce.channels.write"),
        ("get", "/commerce/brand", "commerce.brand.read"),
        ("post", "/commerce/brand/versions", "commerce.brand.write"),
        (
            "post",
            "/commerce/brand/versions/{resource}/publish",
            "commerce.brand.publish",
        ),
        (
            "post",
            "/commerce/brand/rollback",
            "commerce.brand.rollback",
        ),
        ("get", "/commerce/products", "commerce.products.read"),
        ("post", "/commerce/products", "commerce.products.create"),
        (
            "put",
            "/commerce/products/{resource}",
            "commerce.products.write",
        ),
        (
            "post",
            "/commerce/products/{resource}/visibility",
            "commerce.products.publish",
        ),
        (
            "post",
            "/commerce/products/{resource}/remove",
            "commerce.products.delete",
        ),
        ("get", "/commerce/customers", "commerce.customers.read"),
        (
            "get",
            "/commerce/customers/{resource}",
            "commerce.customers.detail",
        ),
        (
            "post",
            "/commerce/customers/{resource}/freeze",
            "commerce.customers.restrict",
        ),
        (
            "post",
            "/commerce/customers/{resource}/unfreeze",
            "commerce.customers.review",
        ),
        (
            "post",
            "/commerce/customers/{resource}/revoke",
            "commerce.sessions.revoke",
        ),
    ])
}
