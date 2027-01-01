FROM rust:1.100-bookworm@sha256:ee8a3230f0354f37138a93947f3e75893448215e160623e125340aa2da114b1d AS build
WORKDIR /src
COPY Cargo.toml Cargo.lock ./
COPY shared shared
COPY database database
COPY deploy/runtime.sql deploy/portal-grants.sql deploy/fulfillment.sql deploy/
COPY hub-api hub-api
COPY portal-api portal-api
COPY portal/locales portal/locales
COPY agent agent
COPY monitor-worker/Cargo.toml monitor-worker/
COPY monitor-worker/src monitor-worker/src
RUN cargo build --locked --release -p hub-api -p portal-api
FROM debian:bookworm-slim@sha256:8fc23199a66929a35c183c2592c022cd5a99f07fd512fc0e1b9cee4b7329fe2c AS portal
COPY --from=build /src/target/release/portal-api /usr/local/bin/portal-api
USER 65534:65534
ENTRYPOINT ["portal-api"]
FROM debian:bookworm-slim@sha256:8fc23199a66929a35c183c2592c022cd5a99f07fd512fc0e1b9cee4b7329fe2c AS hub
COPY --from=build /src/target/release/hub-api /usr/local/bin/hub-api
USER 65534:65534
ENTRYPOINT ["hub-api"]
