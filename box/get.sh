#!/usr/bin/env bash
# Install the latest published version of the box, and nothing not published yet:
#   curl -fsSL https://raw.githubusercontent.com/hearthold-app/hearthold/main/box/get.sh -o get.sh
#   sudo bash get.sh [options of install.sh]
# To choose a version: sudo HEARTHOLD_VERSION=0.9.0-alpha.1 bash get.sh. On a machine that already has a box: sudo box update.
# All in functions, run by the last line: a download cut half-way runs nothing.
set -euo pipefail
REPO=hearthold-app/hearthold
# To check the signature when Docker is there; the same image as COSIGN in versions.lock (a test compares them).
COSIGN=ghcr.io/sigstore/cosign/cosign:v3.1.7@sha256:14c59b6bf8c81a92558aef3628978860e0ca4997797cff8d1bb363d61266134d
die() { printf 'ERROR: %s\n' "$*" >&2; exit 1; }
get() { curl -fsSL --proto '=https' --retry 3 --max-time 300 "$@"; }

# 0.9.0-alpha.2 < 0.9.0: « ~ » sorts before the end of the line.
latest() { # the highest version with a signed archive
  local list v
  list=$(get "https://api.github.com/repos/$REPO/releases?per_page=30") || die "GitHub cannot be reached, or limits this connection: try again in an hour"
  list=$(printf '%s' "$list" | grep -oE '"browser_download_url": *"[^"]+"' | sed -E 's/.*"([^"]+)"$/\1/') || true
  for v in $(printf '%s\n' "$list" | sed -nE "s#^https://github.com/$REPO/releases/download/v([0-9][0-9A-Za-z.-]*)/hearthold-box-\1\.tar\.gz\$#\1#p"); do
    if printf '%s\n' "$list" | grep -qxF "https://github.com/$REPO/releases/download/v$v/hearthold-box-$v.tar.gz.sigstore.json"; then printf '%s\n' "$v"; fi
  done | sed 's/-/~/' | sort -V | tail -n 1 | sed 's/~/-/'
}

main() {
  local v name url rc=0
  case "${1:-}" in -h|--help) sed -n '2,5p' "$0" 2>/dev/null | sed 's/^# \{0,1\}//'; exit 0 ;; esac
  [ "$(id -u)" = 0 ] || die "run it as root: sudo bash get.sh"
  [ ! -f /opt/hearthold-box/state.env ] || die "this machine already has a box. To update it: sudo box update. To change it: sudo box setup"
  command -v curl >/dev/null || die "curl is missing: apt install curl"
  v=${HEARTHOLD_VERSION:-$(latest)}
  [[ $v =~ ^[0-9]+\.[0-9]+\.[0-9]+(-[a-z]+\.[0-9]+)?$ ]] || die "no published version found"
  name="hearthold-box-$v"; url="https://github.com/$REPO/releases/download/v$v/$name.tar.gz"
  TMP=$(mktemp -d); trap 'rm -rf -- "$TMP"' EXIT
  echo "Hearthold box $v"
  get -o "$TMP/archive" "$url" || die "download failed: $url"
  if command -v docker >/dev/null && docker info >/dev/null 2>&1; then
    get -o "$TMP/signature" "$url.sigstore.json" || die "download failed: $url.sigstore.json"
    mkdir "$TMP/in"; install -m 644 "$TMP/archive" "$TMP/signature" "$TMP/in/"; chmod 755 "$TMP" "$TMP/in"
    docker run --rm --read-only --tmpfs /tmp -e HOME=/tmp --cap-drop ALL --security-opt no-new-privileges -v "$TMP/in:/in:ro" "$COSIGN" \
      verify-blob --bundle /in/signature --certificate-identity "https://github.com/$REPO/.github/workflows/release.yml@refs/tags/v$v" \
      --certificate-oidc-issuer https://token.actions.githubusercontent.com /in/archive >/dev/null 2>"$TMP/log" || { tail -n 5 "$TMP/log" >&2; die "the signature of this archive is not valid: nothing was installed"; }
    echo "signature: valid"
  else echo "signature: not checked, Docker is not installed yet (the archive comes from GitHub over HTTPS; « box update » always checks it)"; fi
  tar -xzf "$TMP/archive" -C "$TMP" --no-same-owner
  # The installer keeps a copy of itself with the box: nothing is left here. Its questions need the terminal.
  if [ ! -t 0 ] && { : < /dev/tty; } 2>/dev/null; then bash "$TMP/$name/install.sh" "$@" < /dev/tty || rc=$?; else bash "$TMP/$name/install.sh" "$@" || rc=$?; fi
  if [ "$rc" = 1 ] && [ -f "$TMP/$name/lib/report.sh" ]; then   # these files go away: the report is made now
    printf '\nThe installation stopped. If you ask for help, copy the message above and this report (nothing has been sent):\n\n' >&2
    bash "$TMP/$name/lib/report.sh" </dev/null >&2 || true
    printf '\nAsk for help: https://github.com/%s/issues/new?template=aide-box.yml\n' "$REPO" >&2
  fi
  exit "$rc"
}
main "$@"
