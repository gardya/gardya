#!/usr/bin/env bash
# Build the archive of the box attached to a release, for « box update »:
#   box/scripts/bundle.sh VERSION IMAGE@sha256:… OUTPUT_DIR
# The digest of the Hearthold image is known only once the release is built, so versions.lock at a tag still pins the
# image of the previous version. The archive pins the image of its own version.
set -euo pipefail
VERSION=${1:?version without v, e.g. 0.13.1-alpha.1}
IMAGE=${2:?Hearthold image with its digest}
OUT=${3:?output folder}
ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)
printf '%s' "$VERSION" | grep -Eq '^[0-9]+\.[0-9]+\.[0-9]+(-[a-z]+\.[0-9]+)?$' || { echo "unexpected version: $VERSION" >&2; exit 2; }
printf '%s' "$IMAGE" | grep -Eq '^[a-z0-9./_-]+:[A-Za-z0-9._-]+@sha256:[0-9a-f]{64}$' || { echo "an image with its tag and digest is expected: $IMAGE" >&2; exit 2; }

name="hearthold-box-$VERSION"
tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
mkdir -p "$tmp/$name" "$OUT"
cp -R "$ROOT/box/install.sh" "$ROOT/box/box" "$ROOT/box/compose.yaml" "$ROOT/box/lib" "$ROOT/LICENSE" "$tmp/$name/"
printf '%s\n' "$VERSION" > "$tmp/$name/VERSION"
awk -v image="$IMAGE" '$1 == "HEARTHOLD" { print "HEARTHOLD  " image "  # this repository"; n++; next } { print } END { exit n != 1 }' \
  "$ROOT/box/versions.lock" > "$tmp/$name/versions.lock" || { echo "versions.lock: one HEARTHOLD line expected" >&2; exit 1; }
find "$tmp/$name" -type d -exec chmod 755 {} +
find "$tmp/$name" -type f -exec chmod 644 {} +
chmod 755 "$tmp/$name/install.sh" "$tmp/$name/box"
# Same input, same archive: fixed order, dates and owner.
tar -C "$tmp" --sort=name --mtime='2026-01-01 00:00:00Z' --owner=0 --group=0 --numeric-owner -cf - "$name" | gzip -n > "$OUT/$name.tar.gz"
echo "$OUT/$name.tar.gz"
