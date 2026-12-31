use crate::{controller::admin, service::Hub};
pub(crate) fn routes() -> axum::Router<Hub> {
    admin::<super::Commerce>(&[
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
