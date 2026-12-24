#!/usr/bin/env bash
# Check that an archive of the box was built by the release workflow of Hearthold, for this very version:
#   verify-bundle.sh ARCHIVE VERSION COSIGN_IMAGE      (the signature is ARCHIVE.sigstore.json)
# COSIGN_IMAGE comes from the versions.lock already installed, pinned by digest: never from the archive to check.
# The signature has no key to keep: Sigstore ties it to the workflow file and to the tag that ran it. It catches an archive
# replaced after the release, or the archive of another version; not a takeover of the repository itself.
set -euo pipefail
ARCHIVE=${1:?archive}; VERSION=${2:?version without v}; COSIGN_IMAGE=${3:?cosign image pinned by digest}
WORKFLOW=https://github.com/hearthold-app/hearthold/.github/workflows/release.yml
ISSUER=https://token.actions.githubusercontent.com
case "$COSIGN_IMAGE" in *@sha256:*) ;; *) echo "cosign image not pinned by digest: $COSIGN_IMAGE" >&2; exit 2 ;; esac
for f in "$ARCHIVE" "$ARCHIVE.sigstore.json"; do [ -s "$f" ] || { echo "missing file: $f" >&2; exit 1; }; done
# Given through a folder of its own: the container sees these two files only, and its user can read them.
tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
install -m 644 "$ARCHIVE" "$tmp/archive"
install -m 644 "$ARCHIVE.sigstore.json" "$tmp/signature"
chmod 755 "$tmp"
docker run --rm --read-only --tmpfs /tmp -e HOME=/tmp --cap-drop ALL --security-opt no-new-privileges -v "$tmp:/in:ro" "$COSIGN_IMAGE" \
  verify-blob --bundle /in/signature --certificate-identity "$WORKFLOW@refs/tags/v$VERSION" --certificate-oidc-issuer "$ISSUER" /in/archive
