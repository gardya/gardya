#!/usr/bin/env bash
# Print the multi-architecture digest of an image tag, to update box/versions.lock by hand:
#   box/scripts/pin.sh docker.io/library/caddy 2-alpine
#   box/scripts/pin.sh ghcr.io/paperless-ngx/paperless-ngx 3.6.2
set -euo pipefail
ref=${1:?image without tag, e.g. docker.io/library/caddy}
tag=${2:?tag}
registry=${ref%%/*}
repo=${ref#*/}
case "$registry" in
  docker.io) host="registry-1.docker.io"; token=$(curl -fsS "https://auth.docker.io/token?service=registry.docker.io&scope=repository:$repo:pull" | sed -E 's/.*"token":"([^"]+)".*/\1/') ;;
  ghcr.io)   host=ghcr.io; token=$(curl -fsS "https://ghcr.io/token?scope=repository:$repo:pull" | sed -E 's/.*"token":"([^"]+)".*/\1/') ;;
  *) echo "unsupported registry: $registry" >&2; exit 2 ;;
esac
digest=$(curl -fsSI -H "Authorization: Bearer $token" \
  -H 'Accept: application/vnd.oci.image.index.v1+json,application/vnd.docker.distribution.manifest.list.v2+json' \
  "https://$host/v2/$repo/manifests/$tag" | tr -d '\r' | awk 'tolower($1)=="docker-content-digest:"{print $2}')
[ -n "$digest" ] || { echo "no digest for $ref:$tag" >&2; exit 1; }
echo "$ref:$tag@$digest"
