# Self-hosting the Jade sync server

Sync is optional. Jade works fully offline; this server is only for people who want their own
sync endpoint. There is no telemetry, no analytics and no phone-home: the server talks to nobody
except Let's Encrypt (Caddy, certificate issuance).

## What you get

`deploy/docker-compose.yml` runs two containers:

| Service | Purpose |
|---|---|
| `server` | `jade-sync-server`, non-root, read-only root filesystem, data in the `jade-data` volume (`/data`: `accounts.db`, `users/<id>/collection.db`, `media/`, all SQLite in WAL mode). Not published to the host. |
| `caddy` | TLS termination with automatic HTTPS, the only thing listening on 80/443. Blocks `/metrics`. |

A third service, `backup`, is a one-shot job (below). Postgres and S3/MinIO are not part of this
kit yet; they depend on steps P13.02b and P13.05b.

## Quick start (any VPS with Docker)

1. Point a DNS `A`/`AAAA` record for your domain (for example `sync.example.com`) at the machine
   and open ports 80 and 443.
2. `cd deploy && cp .env.example .env`, then set `SYNC_DOMAIN` and `ACME_EMAIL`.
3. `docker compose up -d --build`. Compose builds the image locally from this repository; nothing
   is pulled from or pushed to a registry except the `caddy`/`alpine` base images.
4. Check: `curl https://sync.example.com/healthz` prints `ok`.
5. In Jade: Settings, Sync, endpoint `https://sync.example.com`, create an account.
6. Once your accounts exist, set `ALLOW_REGISTRATION=false` in `.env` and `docker compose up -d`.

Other hosts (Fly.io, Render, a Raspberry Pi) work the same way: run the image with a persistent
volume at `/data` and put any TLS-terminating proxy in front. Keep `TRUST_PROXY` off unless the
proxy's address range is listed in `TRUSTED_PROXIES`.

## Configuration

All configuration is environment variables.

| Variable | Default | Meaning |
|---|---|---|
| `BIND_ADDR` | `127.0.0.1:8080` | Listen address (the image sets `0.0.0.0:8080`). |
| `DATA_DIR` | `./data` | Collections and media. Image: `/data`. |
| `DATABASE_URL` | `sqlite:./data/accounts.db` | Account database (SQLite only for now). |
| `ALLOW_REGISTRATION` | `true` | Allow new accounts. |
| `QUOTA_BYTES` | `0` (unlimited) | Per-account storage limit. |
| `MAX_COLLECTION_BYTES` | 2 GiB | Largest accepted full upload. |
| `AUTH_RATE_PER_MINUTE` | `30` | Auth requests per client IP per minute. |
| `LOCKOUT_THRESHOLD` | `5` | Failed logins before an account is locked. |
| `TRUST_PROXY` | **off** | Honour `X-Forwarded-For`. See below. |
| `TRUSTED_PROXIES` | empty | Comma-separated CIDRs of your reverse proxies. Required if `TRUST_PROXY` is on. |
| `MEDIA_STORE` | `fs` | Media blob store: `fs` (under `DATA_DIR`) or `s3`. |
| `S3_ENDPOINT` | | With `s3`: `http://host:port` (plain HTTP; use the bundled MinIO or a private network). |
| `S3_BUCKET`, `S3_ACCESS_KEY`, `S3_SECRET_KEY` | | With `s3`: required. Create the bucket first. |
| `S3_REGION` | `us-east-1` | With `s3`: signing region. |
| `RUST_LOG` | `info` | Log level. Logs are JSON and never contain card content. |

### Optional: S3-compatible media storage

Media blobs are stored on the data volume by default. To keep them in MinIO (or any S3-compatible
service reachable over plain HTTP) instead:

1. Set `MEDIA_STORE=s3`, `S3_ENDPOINT=http://minio:9000`, `S3_BUCKET=jade`, `S3_ACCESS_KEY`,
   `S3_SECRET_KEY` in `.env`.
2. `docker compose --profile minio up -d`, then create the bucket (MinIO console or `mc mb`).

Reference counts stay in `DATA_DIR/media/refs.db`, so back up the data volume as usual and back up
the bucket separately. Existing blobs are not migrated when you switch stores. HTTPS endpoints are
not supported yet. Developers: set `JADE_TEST_MINIO_ENDPOINT` to run the MinIO test.

### Proxy trust and per-IP limits

Rate limits and lockouts are per client IP. Behind Caddy every connection comes from the proxy,
so the server must read the real client from `X-Forwarded-For`. That header is trivially forged,
so it is **off by default**, and when `TRUST_PROXY=true` it is only believed if the TCP peer is
inside `TRUSTED_PROXIES`. The header is then read right to left, skipping trusted proxies; the
first untrusted address is the client. The compose file trusts `172.16.0.0/12` (Docker's default
bridge ranges); if your Docker network uses another range, set `TRUSTED_PROXIES` accordingly.
Never put `0.0.0.0/0` there.

## Health and monitoring

* `GET /healthz` returns `ok`; the image's `HEALTHCHECK` runs `jade-sync-server --healthcheck`
  (no shell or curl in the image). Caddy starts only once the server is healthy.
* `GET /metrics` (Prometheus) is reachable inside the compose network only. Scrape it from a
  container on the `internal` network.

## Backups

The data volume holds SQLite databases in WAL mode, so do not copy the files while the server
runs. Use the bundled job, which uses SQLite's online backup API:

```sh
docker compose --profile backup run --rm backup
```

It writes `jade-<UTC timestamp>.tar.gz` to `BACKUP_DIR` (default `deploy/backups`) and keeps the
newest `BACKUP_KEEP` (default 14). Run it from cron, for example
`15 3 * * * cd /srv/jade/deploy && docker compose --profile backup run --rm backup`.
Copy the archives off the machine; a backup on the same disk is not a backup. Backups contain
user collections: protect them like the data itself.

**Restore** into an empty volume with the server stopped:

```sh
docker compose stop server
docker run --rm -v deploy_jade-data:/data -v "$PWD/backups":/backups \
  -v "$PWD/scripts":/scripts alpine sh /scripts/restore.sh /backups/jade-<stamp>.tar.gz
docker compose start server
```

`restore.sh` refuses to touch a non-empty `/data`. Clients that were ahead of the restored state
will be asked to choose a direction on their next sync (full sync); Jade never picks silently
when both sides have content.

## Upgrades

```sh
git pull
cd deploy && docker compose up -d --build
```

Back up first. The server refuses clients with an incompatible protocol version
(`426 Please update Jade`), and the account database migrates itself on start. Roll back by
checking out the previous version, rebuilding and, if a migration ran, restoring the backup.

### Upgrading from before the rename

Installs from before the product was named Jade keep their data in the volume
`deploy_athena-data`; the stack now uses `deploy_jade-data`. <!-- jade-rename: legacy -->
The first upgrade after the rename replaces the plain upgrade above. Run it from `deploy/`. It
backs up with the old version, stops the server, copies the data into a fresh volume (refusing a
volume that already holds data, as `restore.sh` does) and only then starts the new server:

```sh
docker compose --profile backup run --rm backup   # before git pull: backs up the old volume
docker compose stop server
git pull
docker compose up --no-start --build server       # builds; creates the empty new volume
OLD=deploy_athena-data  # jade-rename: legacy
docker run --rm -v "$OLD":/from:ro -v deploy_jade-data:/to alpine sh -c \
  '[ -z "$(ls -A /to)" ] || { echo "refusing: /to is not empty" >&2; exit 1; }; cp -a /from/. /to/'
docker compose up -d server
docker compose ps server                          # wait for healthy, then sync a client
```

If the copy refuses, a server has already run on `deploy_jade-data`: stop and find out which
volume holds your accounts before you change either. Keep the old volume until your clients have
synced, then remove it: `docker volume rm deploy_athena-data`. <!-- jade-rename: legacy -->

The rename also changes, for operators:

* Backups: the rotation keeps `jade-*.tar.gz` and never prunes the old `athena-*.tar.gz`; <!-- jade-rename: legacy -->
  delete those by hand once a `jade-*` backup exists.
* Metrics: the Prometheus names changed from `athena_*` to `jade_*`; update your alerts. <!-- jade-rename: legacy -->
* Sync: the protocol header is now `X-Jade-Sync-Version`. Upgrade the server and every client
  together: a client and a server from either side of the rename refuse each other with `426`
  ("Please update").

## Security checklist

* Only Caddy publishes ports; the server container is read-only with all capabilities dropped.
* Passwords are hashed with argon2id; tokens are stored hashed; logins are rate limited per IP and
  locked out per account.
* Set `ALLOW_REGISTRATION=false` once your accounts exist.
* Keep the host and Docker up to date.
