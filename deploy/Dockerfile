# Athena sync server image. Build from the repository root:
#   docker build -f deploy/Dockerfile -t athena-sync-server .
FROM rust:1-bookworm AS build
WORKDIR /src
COPY . .
RUN cargo build --release --locked -p athena-sync-server \
    && strip target/release/athena-sync-server

# Distroless "cc": glibc + CA certs, no shell, runs as the built-in non-root user.
FROM gcr.io/distroless/cc-debian12:nonroot
COPY --from=build /src/target/release/athena-sync-server /usr/local/bin/athena-sync-server
ENV BIND_ADDR=0.0.0.0:8080 \
    DATA_DIR=/data \
    DATABASE_URL=sqlite:/data/accounts.db
VOLUME ["/data"]
EXPOSE 8080
USER nonroot
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
    CMD ["/usr/local/bin/athena-sync-server", "--healthcheck"]
ENTRYPOINT ["/usr/local/bin/athena-sync-server"]
