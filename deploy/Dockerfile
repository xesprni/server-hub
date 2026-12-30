FROM rust:1.100-bookworm AS build
WORKDIR /src
COPY Cargo.toml Cargo.lock ./
COPY shared shared
COPY hub-api hub-api
COPY agent agent
COPY monitor-worker/Cargo.toml monitor-worker/
COPY monitor-worker/src monitor-worker/src
RUN cargo build --locked --release -p hub-api
FROM debian:bookworm-slim
COPY --from=build /src/target/release/hub-api /usr/local/bin/hub-api
USER 65534:65534
ENTRYPOINT ["hub-api"]
