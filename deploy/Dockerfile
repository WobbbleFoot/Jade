# Jade sync server image. Build from the repository root:
#   docker build -f deploy/Dockerfile -t jade-sync-server .
FROM rust:1-bookworm AS build
WORKDIR /src
COPY . .
RUN cargo build --release --locked -p jade-sync-server \
    && strip target/release/jade-sync-server

# Distroless "cc": glibc + CA certs, no shell, runs as the built-in non-root user.
FROM gcr.io/distroless/cc-debian12:nonroot
COPY --from=build /src/target/release/jade-sync-server /usr/local/bin/jade-sync-server
ENV BIND_ADDR=0.0.0.0:8080 \
    DATA_DIR=/data \
    DATABASE_URL=sqlite:/data/accounts.db
VOLUME ["/data"]
EXPOSE 8080
USER nonroot
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
    CMD ["/usr/local/bin/jade-sync-server", "--healthcheck"]
# SIGTERM (Docker's default, stated here so it stays): the server stops accepting connections
# and answers the HTTP requests already in flight, then exits. A sync is several requests, so one
# spanning the stop is cut off, rolled back and retried by the client. Compose allows 40 s.
STOPSIGNAL SIGTERM
ENTRYPOINT ["/usr/local/bin/jade-sync-server"]
