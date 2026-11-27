#!/bin/sh
# Restore an archive made by backup.sh into an EMPTY data volume. Stop the server first.
set -eu
ARCHIVE="${1:?usage: restore.sh <archive.tar.gz>}"
DATA="${DATA_DIR:-/data}"
if [ -n "$(ls -A "$DATA" 2>/dev/null)" ]; then
    echo "refusing: $DATA is not empty" >&2
    exit 1
fi
tar -xzf "$ARCHIVE" -C "$DATA" --strip-components=1
echo "restored into $DATA"
