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
| `MAX_CONCURRENT_MEDIA_UPLOADS` | `2` | Media uploads running at once, all users together (1 to 1024); more get "server busy". |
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

The same rule decides the drain budget of closing connections: the server drains at most 8
closing connections per client address and 256 in all. A trusted proxy counts toward the 256
only, so behind Caddy all clients share that pool. Without `TRUST_PROXY`, Caddy is one address
with 8 drains. Past the budget a connection closes without draining: requests are unaffected,
but a refusal sent before an upload's body was read can reach the client as a reset instead.

How far that budget reaches: without a trusted proxy, 32 client addresses (32 IPv4 addresses, or
32 IPv6 /64 prefixes) with 8 slow refused uploads each fill all 256 places, and for up to 30 s
(the longest drain) no connection lingers, for any user. Users behind one NAT or carrier-grade
NAT address share that address's 8 drains.

**Known limit of the default setup.** The compose file sets `TRUST_PROXY=true`, so every
connection comes from Caddy, a trusted proxy, and no per-client cap applies. One client behind
Caddy can hold all 256 drains with slow refused uploads, each for up to 30 s. Meanwhile every
other user's early refusal (an expired login `401`, an upload over the limit `413`, a media
upload busy `409`) is lost the same way, and their app shows a connection error instead of the
refusal. A per-client drain cap behind the proxy is planned
(DRAIN-PROXY-CLIENT-KEY).

## Health and monitoring

* `GET /healthz` returns `ok`; the image's `HEALTHCHECK` runs `jade-sync-server --healthcheck`
  (no shell or curl in the image). Caddy starts only once the server is healthy.
* `GET /metrics` (Prometheus) is reachable inside the compose network only. Scrape it from a
  container on the `internal` network.

### Stopping and restarting

`docker compose stop`, `down` and `restart` send SIGTERM. What finishes is the HTTP request
in flight, not the whole sync. A sync is several requests, so a sync that spans the stop is
cut off part way: the server rolls it back and the client retries it later. Nothing is lost,
because an unfinished sync changes neither side.

`docker compose stop` and `down` stop Caddy first, because it depends on the server:

1. Caddy stops taking new connections and lets each proxied request in flight finish for up
   to 30 s (`grace_period` in the `Caddyfile`). A request that needs longer, such as a large
   full upload on a slow link, is cut off at 30 s and the client retries the sync.
2. Then the server gets SIGTERM. Caddy was its only client, so nothing is left in flight. It
   stops taking connections, logs `shutdown complete` and exits with status 0.

Stopped on its own (`docker compose stop server`, systemd, a bare `docker run`), the server
answers the requests already in flight, and a closing connection can drain for up to 30 s
after its last reply. The compose file gives both containers `stop_grace_period: 40s`, because
Docker's default of 10 s is too short for either drain. If you run the server another way,
allow it at least 40 s too (`TimeoutStopSec=40`, `docker stop -t 40`). A server killed before
it finishes (a timeout, a power cut) also loses nothing: the client retries the sync.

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

Upgrading an install from before the product was named Jade? Skip the two commands below and
follow [Upgrading from before the rename](#upgrading-from-before-the-rename) instead, once.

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
The first upgrade after the rename replaces the plain upgrade above. Run it once, from `deploy/`,
whether or not you have already run `git pull`. Paste the whole block: it stops at the first
failure. It checks that the old volume exists, builds the new image while the server still runs,
backs up the old volume, stops the server, copies the data into the new volume and only then
starts the new server. The copy refuses an empty old volume, and a new volume that already holds
data (as `restore.sh` does).

```sh
(
  set -eu
  OLD=deploy_athena-data  # jade-rename: legacy
  NEW=deploy_jade-data
  docker volume inspect "$OLD" >/dev/null || {
    echo "no volume $OLD: find the old volume with docker volume ls" >&2; exit 1; }
  git pull
  docker compose build server                       # the server keeps running
  docker run --rm -v "$OLD":/data -v "$PWD/backups":/backups \
    -v "$PWD/scripts/backup.sh":/backup.sh:ro alpine:3 sh /backup.sh
  docker compose stop server
  docker compose up --no-start server               # creates the new, empty volume
  docker volume inspect "$NEW" >/dev/null || {
    echo "no volume $NEW: find the new volume with docker volume ls" >&2; exit 1; }
  docker run --rm -v "$OLD":/from:ro -v "$NEW":/to alpine:3 sh -c '
    [ -n "$(ls -A /from)" ] || { echo "refusing: the old volume is empty" >&2; exit 1; }
    [ -z "$(ls -A /to)" ] || { echo "refusing: the new volume is not empty" >&2; exit 1; }
    cp -a /from/. /to/'
  docker compose up -d server
  docker compose ps server                          # wait for healthy, then sync a client
)
```

Compose names volumes after the project: `deploy`, unless you use `-p` or `COMPOSE_PROJECT_NAME`.
If the first check fails, set `OLD` and `NEW` to the names `docker volume ls` shows, and pass the
same `-p` to every `docker compose` command. The backup goes to `deploy/backups`. It mounts the old
volume writable, as the backup job does, because SQLite cannot back up a WAL database from a
read-only mount.

If the copy refuses, the server stays stopped. An empty old volume means `OLD` names the wrong
volume. If the new volume is not empty and an earlier run of this block succeeded, you are done:
your data is in the new volume, so start it with `docker compose up -d server`. If the plain
upgrade ran first instead, the new server started on an empty volume, which holds only what was
created since. Back it up and remove it, then run the block above again:

```sh
(
  set -eu
  docker compose --profile backup run --rm backup   # keeps a copy of the new volume
  docker compose rm -s -f server                    # the container that uses it
  docker volume rm deploy_jade-data
)
```

Keep the old volume until your clients have synced. Then remove it and the old image:
`docker volume rm deploy_athena-data` and `docker image rm athena-sync-server:local`. <!-- jade-rename: legacy -->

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
