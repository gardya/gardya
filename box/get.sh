#!/usr/bin/env bash
# Install the latest published version of the box, and nothing not published yet:
#   curl -fsSL https://raw.githubusercontent.com/hearthold-app/hearthold/main/box/get.sh -o get.sh
#   sudo bash get.sh [options of install.sh]
# To choose a version: sudo HEARTHOLD_VERSION=0.13.2-alpha.1 bash get.sh. On a machine that already has a box: sudo box update.
# An installation stopped half-way goes on with the same command, with a newer version if there is one.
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
get() { curl -fsSL --proto '=https' --retry 3 --connect-timeout 20 --max-time 300 "$@"; }
no_download() { say 'download failed: %s' 'échec du téléchargement : %s' "$1" >&2; return 1; }

# 0.9.0-alpha.2 < 0.9.0: « ~ » sorts before the end of the line.
newer() { [ "$1" != "$2" ] && [ "$(printf '%s\n%s\n' "$1" "$2" | sed 's/-/~/' | sort -V | tail -n 1 | sed 's/~/-/')" = "$1" ]; }
latest() { # the highest version with a signed archive; 1: no answer
  local list v
  list=$(get "https://api.github.com/repos/$REPO/releases?per_page=30") || return 1
  list=$(printf '%s' "$list" | grep -oE '"browser_download_url": *"[^"]+"' | sed -E 's/.*"([^"]+)"$/\1/') || true
  for v in $(printf '%s\n' "$list" | sed -nE "s#^https://github.com/$REPO/releases/download/v([0-9][0-9A-Za-z.-]*)/hearthold-box-\1\.tar\.gz\$#\1#p"); do
    if printf '%s\n' "$list" | grep -qxF "https://github.com/$REPO/releases/download/v$v/hearthold-box-$v.tar.gz.sigstore.json"; then printf '%s\n' "$v"; fi
  done | sed 's/-/~/' | sort -V | tail -n 1 | sed 's/~/-/'
}

# Called by bring, where « set -e » does not work: each command that may fail says what happens then.
check() { # VERSION: the archive was built by the release workflow of Hearthold, for this very version
  local arch sum tool
  case "$(uname -m)" in
    x86_64) arch=amd64 sum=$COSIGN_AMD64 ;; aarch64) arch=arm64 sum=$COSIGN_ARM64 ;;
    *) die 'architecture %s is not supported (amd64 or arm64)' 'l’architecture %s n’est pas prise en charge (amd64 ou arm64)' "$(uname -m)" ;;
  esac
  tool="https://github.com/sigstore/cosign/releases/download/$COSIGN/cosign-linux-$arch"
  say 'checking the signature (150 MB to download, removed afterwards)…' 'vérification de la signature (150 Mo à télécharger, effacés ensuite)…'
  get --max-time 3600 -o "$TMP/cosign" "$tool" || { no_download "$tool"; return 1; }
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
# A version, checked, in $TMP/new. 1: a download failed. A signature that is not valid stops everything.
bring() { # VERSION
  local url="https://github.com/$REPO/releases/download/v$1/hearthold-box-$1.tar.gz"
  TMP=$(mktemp -d) || exit 1; trap 'rm -rf -- "$TMP"' EXIT
  say 'Hearthold box %s' 'Box Hearthold %s' "$1"
  get -o "$TMP/archive" "$url" || { no_download "$url"; return 1; }
  get -o "$TMP/signature" "$url.sigstore.json" || { no_download "$url.sigstore.json"; return 1; }
  check "$1" || return 1
  mkdir "$TMP/new"
  tar -xzf "$TMP/archive" -C "$TMP/new" --strip-components=1 --no-same-owner || die 'the archive could not be unpacked: nothing was installed' 'l’archive n’a pas pu être ouverte : rien n’a été installé'
}
# PostgreSQL does not read the files of another major version: a box removed with its data kept stays on its own then.
same_databases() { # the copy left here against $TMP/new
  local name dir a b data
  # shellcheck disable=SC1091
  data=$(. "$HAVE/state.env"; printf '%s' "${DATA_DIR:-}") || return 1
  while read -r name dir; do
    [ -d "$data/$dir" ] || continue
    a=$(major "$HAVE/src/versions.lock" "$name"); b=$(major "$TMP/new/versions.lock" "$name")
    [ -z "$a" ] || [ -z "$b" ] || [ "$a" = "$b" ] || return 1
  done <<< $'POSTGRES paperless/db\nIMMICHDB immich/db'
}
major() { awk -v n="$2" '$1 == n {print $2}' "$1" | sed -E 's/@.*//; s/.*://; s/^([0-9]+).*/\1/'; }
# shellcheck disable=SC2317  # called by the trap
stopped() { say '\nStopped. To go on: the same command again.' '\nArrêté. Pour continuer : la même commande.' >&2; exit 130; }
main() {
  local v="" have="" asked=${HEARTHOLD_VERSION:-} form='^[0-9]+\.[0-9]+\.[0-9]+(-[a-z]+\.[0-9]+)?$'
  case "${1:-}" in -h|--help) sed -n '2,6p' "$0" 2>/dev/null | sed 's/^# \{0,1\}//'; exit 0 ;; esac
  [ "$(id -u)" = 0 ] || die 'run it as root: sudo bash get.sh' 'à lancer en administrateur : sudo bash get.sh'
  [ ! -e "$BOX_COMMAND" ] || die 'this machine already has a box. To update it: sudo box update. To change it: sudo box setup' 'cette machine a déjà une box. Pour la mettre à jour : sudo box update. Pour la modifier : sudo box setup'
  # Without a trap, Ctrl+C is lost when the program running (docker compose) ends by itself on it.
  trap stopped INT
  [ -z "$asked" ] || [[ $asked =~ $form ]] || die 'HEARTHOLD_VERSION: a version such as 0.12.0-alpha.1 is expected' 'HEARTHOLD_VERSION : une version comme 0.12.0-alpha.1 est attendue'
  # Stopped half-way, or removed with its data kept: the copy it left goes on, unless there is something newer. Never back to an older one by itself.
  if [ -f "$HAVE/state.env" ] && [ -f "$HAVE/src/install.sh" ]; then
    have=$(head -n 1 "$HAVE/src/VERSION" 2>/dev/null) || true; have=${have:-?}
    say 'an installation is already begun here (version %s): going on with it' 'une installation est déjà commencée ici (version %s) : elle continue' "$have"
  fi
  command -v curl >/dev/null || [ -n "$have" ] || die 'curl is missing: apt install curl' 'il manque curl : apt install curl'
  if [ -n "$asked" ]; then v=$asked
  elif ! v=$(latest); then
    [ -n "$have" ] || die 'GitHub cannot be reached, or limits this connection: try again in an hour' 'GitHub est hors d’atteinte, ou limite cette connexion : réessayez dans une heure'
    say 'GitHub cannot be reached: going on with the version already here' 'GitHub est hors d’atteinte : suite avec la version déjà là'
    install_from "$HAVE/src" "$@"
  fi
  if [ -n "$have" ]; then
    if [ "$v" = "$have" ] || { [ -z "$asked" ] && { [ "$have" = '?' ] || [ -z "$v" ] || ! newer "$v" "$have"; }; }; then install_from "$HAVE/src" "$@"; fi
  fi
  [[ $v =~ $form ]] || die 'no published version found' 'aucune version publiée trouvée'
  if ! bring "$v"; then
    if [ -z "$have" ] || [ -n "$asked" ]; then exit 1; fi
    say 'going on with the version already here (%s)' 'suite avec la version déjà là (%s)' "$have"
    install_from "$HAVE/src" "$@"
  fi
  if [ -n "$have" ] && ! same_databases; then
    [ -z "$asked" ] || die 'version %s cannot read the databases already here (another version of PostgreSQL): nothing was changed' 'la version %s ne peut pas lire les bases de données déjà là (autre version de PostgreSQL) : rien n’a été modifié' "$v"
    say 'version %s cannot read the databases already here: going on with version %s' 'la version %s ne peut pas lire les bases de données déjà là : suite avec la version %s' "$v" "$have"
    install_from "$HAVE/src" "$@"
  fi
  install_from "$TMP/new" "$@"   # it keeps a copy of itself with the box: nothing is left here
}
main "$@"
