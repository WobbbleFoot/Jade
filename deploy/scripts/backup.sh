#!/bin/sh
# Consistent backup of the Athena server data volume (mounted at /data).
# SQLite files are copied with the online backup API (safe under WAL), blobs with cp.
set -eu
DATA="${DATA_DIR:-/data}"
OUT="${BACKUP_OUT:-/backups}"
KEEP="${BACKUP_KEEP:-14}"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
DEST="$OUT/athena-$STAMP"
command -v sqlite3 >/dev/null 2>&1 || apk add --no-cache sqlite >/dev/null
mkdir -p "$DEST"
find "$DATA" -name '*.db' | while read -r db; do
    rel="${db#"$DATA"/}"
    mkdir -p "$DEST/$(dirname "$rel")"
    sqlite3 "$db" ".backup '$DEST/$rel'"
done
# Content-addressed media blobs are immutable, so a plain copy is consistent.
if [ -d "$DATA/media" ]; then
    mkdir -p "$DEST/media"
    cp -a "$DATA/media/." "$DEST/media/"
fi
tar -C "$OUT" -czf "$DEST.tar.gz" "athena-$STAMP"
rm -rf "$DEST"
# Keep the newest $KEEP archives.
ls -1t "$OUT"/athena-*.tar.gz | tail -n +"$((KEEP + 1))" | while read -r old; do rm -f "$old"; done
echo "backup written: $DEST.tar.gz"
