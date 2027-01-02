FROM rust:1.100-bookworm@sha256:ee8a3230f0354f37138a93947f3e75893448215e160623e125340aa2da114b1d AS build
WORKDIR /src
COPY Cargo.toml Cargo.lock ./
COPY LICENSES/ LICENSES/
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
COPY deploy/crate-notices.sh deploy/
RUN sh deploy/crate-notices.sh > /src/crate-notices.txt && test -s /src/crate-notices.txt
FROM debian:bookworm-slim@sha256:8fc23199a66929a35c183c2592c022cd5a99f07fd512fc0e1b9cee4b7329fe2c AS portal
COPY --from=build /src/target/release/portal-api /usr/local/bin/portal-api
COPY --from=build /src/crate-notices.txt /usr/share/licenses/server-hub/
COPY LICENSE /usr/share/licenses/server-hub/LICENSE
COPY THIRD_PARTY_NOTICES.md /usr/share/licenses/server-hub/
COPY LICENSES/ /usr/share/licenses/server-hub/LICENSES/
LABEL org.opencontainers.image.licenses="GPL-3.0-only"
USER 65534:65534
ENTRYPOINT ["portal-api"]
FROM debian:bookworm-slim@sha256:8fc23199a66929a35c183c2592c022cd5a99f07fd512fc0e1b9cee4b7329fe2c AS hub
COPY --from=build /src/target/release/hub-api /usr/local/bin/hub-api
COPY --from=build /src/crate-notices.txt /usr/share/licenses/server-hub/
COPY LICENSE /usr/share/licenses/server-hub/LICENSE
COPY THIRD_PARTY_NOTICES.md /usr/share/licenses/server-hub/
COPY LICENSES/ /usr/share/licenses/server-hub/LICENSES/
LABEL org.opencontainers.image.licenses="GPL-3.0-only"
USER 65534:65534
ENTRYPOINT ["hub-api"]
