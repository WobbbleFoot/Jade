#!/usr/bin/env bash
# Re-creates tools/parity/anki-ref/ from the pinned Anki tag (master only; see the folder's README).
# Usage: tools/parity/update-anki-ref.sh
# The tag and commit are pinned here on purpose: changing them changes the project's parity target.
set -euo pipefail

TAG="26.09.4"
COMMIT="c06370ff4d87cb48d825f90cc83e02b9a4e84ecd"
UPSTREAM="https://github.com/ankitects/anki.git"

root="$(git -C "$(dirname "$0")" rev-parse --show-toplevel)"
dest="$root/tools/parity/anki-ref"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

git -c advice.detachedHead=false clone -q --depth 1 --branch "$TAG" --filter=blob:none --sparse "$UPSTREAM" "$work/anki"
git -C "$work/anki" sparse-checkout set --no-cone '/rslib/src/**' '/rslib/io/**' '/proto/anki/**' '/ts/**' '/qt/aqt/reviewer.py' '/pylib/anki/latex.py' '/qt/aqt/webview.py' '/qt/aqt/utils.py' '/qt/aqt/url_schemes.py' '/qt/aqt/profiles.py' '/LICENSE' '/CONTRIBUTORS'

got="$(git -C "$work/anki" rev-parse HEAD)"
if [ "$got" != "$COMMIT" ]; then
  echo "tag $TAG is at $got, expected $COMMIT — refusing to update" >&2
  exit 1
fi
if [ -n "$(find "$work/anki/rslib" "$work/anki/proto" "$work/anki/ts" "$work/anki/qt" "$work/anki/pylib" -type l -print -quit)" ]; then
  echo "upstream tree contains symlinks — refusing to copy" >&2
  exit 1
fi

# Keep our README; replace everything else.
find "$dest" -mindepth 1 -maxdepth 1 ! -name README.md -exec rm -rf {} +
mkdir -p "$dest/rslib" "$dest/proto" "$dest/qt/aqt" "$dest/pylib/anki"
cp -R "$work/anki/rslib/src" "$dest/rslib/src"
cp -R "$work/anki/rslib/io" "$dest/rslib/io"
cp "$work/anki/qt/aqt/reviewer.py" "$dest/qt/aqt/reviewer.py"
cp "$work/anki/qt/aqt/webview.py" "$dest/qt/aqt/webview.py"
cp "$work/anki/qt/aqt/utils.py" "$dest/qt/aqt/utils.py"
cp "$work/anki/qt/aqt/url_schemes.py" "$dest/qt/aqt/url_schemes.py"
cp "$work/anki/qt/aqt/profiles.py" "$dest/qt/aqt/profiles.py"
cp "$work/anki/pylib/anki/latex.py" "$dest/pylib/anki/latex.py"
cp -R "$work/anki/proto/anki" "$dest/proto/anki"
cp -R "$work/anki/ts" "$dest/ts"
cp "$work/anki/LICENSE" "$work/anki/CONTRIBUTORS" "$dest/"

echo "anki-ref: $(find "$dest" -type f | wc -l) files at $TAG ($COMMIT)"
git -C "$root" status --short -- tools/parity/anki-ref | head -20
