#!/usr/bin/env bash
# Install the latest published version of the box, and nothing not published yet:
#   curl -fsSL https://raw.githubusercontent.com/hearthold-app/hearthold/main/box/get.sh -o get.sh
#   sudo bash get.sh [options of install.sh]
# To choose a version: sudo HEARTHOLD_VERSION=0.12.0-alpha.1 bash get.sh. On a machine that already has a box: sudo box update.
# All in functions, run by the last line: a download cut half-way runs nothing.
# shellcheck disable=SC1112  # French apostrophes
set -euo pipefail
REPO=hearthold-app/hearthold
# To check the signature on a new machine, where Docker is not there yet: the program itself, known by its SHA-256.
# Same version as COSIGN in versions.lock (a test compares them); sums from cosign_checksums.txt of that release.
COSIGN=v3.1.7
COSIGN_AMD64=51c91de4d1a42872db0067b48518175e8cb08f6c1d53c21bdc8cb1c552f53afe
COSIGN_ARM64=c84ae4e7cf6e53144927a255cc74f160d737d916332d2e78eec681ec33b90977
# Alone when it runs, so with its own texts: English, French, then the values (%s) of both. Same choice of language as lib/i18n.sh.
case "${BOX_MESSAGES:-${LC_ALL:-${LC_MESSAGES:-${LANG:-}}}}" in fr*) FRENCH=1 ;; *) FRENCH=0 ;; esac
# shellcheck disable=SC2059
say() { local text=$1; [ "$FRENCH" = 0 ] || text=$2; shift 2; printf -- "$text\n" "$@"; }
die() { { printf '%s' "$([ "$FRENCH" = 1 ] && echo 'ERREUR : ' || echo 'ERROR: ')"; say "$@"; } >&2; exit 1; }
get() { curl -fsSL --proto '=https' --retry 3 --max-time 300 "$@"; }

# 0.9.0-alpha.2 < 0.9.0: « ~ » sorts before the end of the line.
latest() { # the highest version with a signed archive
  local list v
  list=$(get "https://api.github.com/repos/$REPO/releases?per_page=30") || die 'GitHub cannot be reached, or limits this connection: try again in an hour' 'GitHub est hors d’atteinte, ou limite cette connexion : réessayez dans une heure'
  list=$(printf '%s' "$list" | grep -oE '"browser_download_url": *"[^"]+"' | sed -E 's/.*"([^"]+)"$/\1/') || true
  for v in $(printf '%s\n' "$list" | sed -nE "s#^https://github.com/$REPO/releases/download/v([0-9][0-9A-Za-z.-]*)/hearthold-box-\1\.tar\.gz\$#\1#p"); do
    if printf '%s\n' "$list" | grep -qxF "https://github.com/$REPO/releases/download/v$v/hearthold-box-$v.tar.gz.sigstore.json"; then printf '%s\n' "$v"; fi
  done | sed 's/-/~/' | sort -V | tail -n 1 | sed 's/~/-/'
}

check() { # VERSION: the archive was built by the release workflow of Hearthold, for this very version
  local arch sum tool
  case "$(uname -m)" in
    x86_64) arch=amd64 sum=$COSIGN_AMD64 ;; aarch64) arch=arm64 sum=$COSIGN_ARM64 ;;
    *) die 'architecture %s is not supported (amd64 or arm64)' 'l’architecture %s n’est pas prise en charge (amd64 ou arm64)' "$(uname -m)" ;;
  esac
  tool="https://github.com/sigstore/cosign/releases/download/$COSIGN/cosign-linux-$arch"
  say 'checking the signature (150 MB to download, removed afterwards)…' 'vérification de la signature (150 Mo à télécharger, effacés ensuite)…'
  get --max-time 3600 -o "$TMP/cosign" "$tool" || die 'download failed: %s' 'échec du téléchargement : %s' "$tool"
  printf '%s  %s\n' "$sum" "$TMP/cosign" | sha256sum -c --quiet >/dev/null 2>&1 || die 'the program that checks signatures is not the expected one: nothing was installed' 'le programme qui vérifie les signatures n’est pas celui attendu : rien n’a été installé'
  chmod 700 "$TMP/cosign"
  HOME=$TMP "$TMP/cosign" verify-blob --bundle "$TMP/signature" --certificate-identity "https://github.com/$REPO/.github/workflows/release.yml@refs/tags/v$1" \
    --certificate-oidc-issuer https://token.actions.githubusercontent.com "$TMP/archive" >/dev/null 2>"$TMP/log" || { tail -n 5 "$TMP/log" >&2; die 'the signature of this archive is not valid: nothing was installed' 'la signature de cette archive n’est pas valable : rien n’a été installé'; }
  rm -rf -- "$TMP/cosign" "$TMP/.sigstore"
  say 'signature: valid' 'signature : valable'
}

HAVE=/opt/hearthold-box BOX_COMMAND=/usr/local/bin/box   # the command comes last: without it, the installation is not finished
install_from() { # FOLDER OPTIONS…: the installer, whose questions need the terminal, then the end of this script
  local from=$1 rc=0; shift
  if [ ! -t 0 ] && { : < /dev/tty; } 2>/dev/null; then bash "$from/install.sh" "$@" < /dev/tty || rc=$?; else bash "$from/install.sh" "$@" || rc=$?; fi
  if [ "$rc" = 1 ] && [ -f "$from/lib/report.sh" ]; then   # these files may go away: the report is made now
    say '\nThe installation stopped. If you ask for help, copy the message above and this report (nothing has been sent):\n' \
      '\nL’installation s’est arrêtée. Si vous demandez de l’aide, copiez le message ci-dessus et ce rapport (rien n’a été envoyé) :\n' >&2
    bash "$from/lib/report.sh" </dev/null >&2 || true
    say '\nAsk for help: https://github.com/%s/issues/new?template=aide-box.yml' '\nDemander de l’aide : https://github.com/%s/issues/new?template=aide-box.yml' "$REPO" >&2
  fi
  exit "$rc"
}
main() {
  local v name url
  case "${1:-}" in -h|--help) sed -n '2,5p' "$0" 2>/dev/null | sed 's/^# \{0,1\}//'; exit 0 ;; esac
  [ "$(id -u)" = 0 ] || die 'run it as root: sudo bash get.sh' 'à lancer en administrateur : sudo bash get.sh'
  if [ -f "$HAVE/state.env" ] && [ ! -e "$BOX_COMMAND" ] && [ -f "$HAVE/src/install.sh" ]; then   # stopped half-way, or removed with its data kept: the copy it left goes on
    say 'an installation is already begun here: going on with it' 'une installation est déjà commencée ici : elle continue'
    install_from "$HAVE/src" "$@"
  fi
  [ ! -e "$BOX_COMMAND" ] || die 'this machine already has a box. To update it: sudo box update. To change it: sudo box setup' 'cette machine a déjà une box. Pour la mettre à jour : sudo box update. Pour la modifier : sudo box setup'
  command -v curl >/dev/null || die 'curl is missing: apt install curl' 'il manque curl : apt install curl'
  v=${HEARTHOLD_VERSION:-$(latest)}
  [[ $v =~ ^[0-9]+\.[0-9]+\.[0-9]+(-[a-z]+\.[0-9]+)?$ ]] || die 'no published version found' 'aucune version publiée trouvée'
  name="hearthold-box-$v"; url="https://github.com/$REPO/releases/download/v$v/$name.tar.gz"
  TMP=$(mktemp -d); trap 'rm -rf -- "$TMP"' EXIT
  say 'Hearthold box %s' 'Box Hearthold %s' "$v"
  get -o "$TMP/archive" "$url" || die 'download failed: %s' 'échec du téléchargement : %s' "$url"
  get -o "$TMP/signature" "$url.sigstore.json" || die 'download failed: %s' 'échec du téléchargement : %s' "$url.sigstore.json"
  check "$v"
  tar -xzf "$TMP/archive" -C "$TMP" --no-same-owner
  install_from "$TMP/$name" "$@"   # it keeps a copy of itself with the box: nothing is left here
}
main "$@"
