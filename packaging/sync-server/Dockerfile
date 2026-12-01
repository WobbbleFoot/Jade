# syntax=docker/dockerfile:1
# Jade sync server image (P16.08). Build from the repository root:
#   docker build -f packaging/sync-server/Dockerfile -t jade-sync-server .
# Run:
#   docker run -p 8080:8080 -v jade-sync:/data jade-sync-server
# Configuration is environment-only (SYNC_PROTOCOL §1); put a TLS proxy in front.

ARG RUST_VERSION=1.100.0

FROM rust:${RUST_VERSION}-slim-bookworm AS build
WORKDIR /src
# The whole workspace is needed for Cargo to resolve members; only the server is compiled
# (rusqlite is bundled, so no system SQLite/OpenSSL is needed).
COPY . .
RUN cargo build --locked --release -p jade-sync-server \
 && install -Dm755 target/release/jade-sync-server /out/jade-sync-server

FROM debian:bookworm-slim
RUN useradd --system --uid 10001 --home-dir /data jade \
 && mkdir -p /data && chown jade /data
COPY --from=build /out/jade-sync-server /usr/local/bin/jade-sync-server
COPY LICENSE /usr/share/doc/jade-sync-server/LICENSE
ENV BIND_ADDR=0.0.0.0:8080 \
    DATA_DIR=/data \
    DATABASE_URL=sqlite:/data/accounts.db
USER jade
VOLUME ["/data"]
EXPOSE 8080
ENTRYPOINT ["/usr/local/bin/jade-sync-server"]
