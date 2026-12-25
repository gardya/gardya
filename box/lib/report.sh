#!/usr/bin/env bash
# box report: what someone needs to help with a box, and nothing about the household. Nothing is sent anywhere.
# Works without a box too (an installation that failed): sudo hearthold/box/lib/report.sh
#
# Rule of this file: it prints words written here, numbers, and values that « is » recognised by their shape. No line of a
# log, no name, path, address, domain or message of an application. Logs are counted, never quoted.
set -euo pipefail
export LC_ALL=C
BOX_DIR=${BOX_DIR:-/opt/hearthold-box}
# shellcheck source=box/lib/i18n.sh
. "${BASH_SOURCE[0]%/*}/i18n.sh"; load_lang "$(sed -n 's/^BOX_LANG=//p' "$BOX_DIR/state.env" 2>/dev/null || true)"
OUT="" ASK=1
while [ $# -gt 0 ]; do
  case "$1" in
    --out) OUT=${2:-}; [ -n "$OUT" ] || { say '--out FILE' >&2; exit 2; }; ASK=0; shift 2 ;;
    -h|--help) if [ "$MSG_LANG" = fr ]; then cat <<'EOF'
box report [--out FILE | --share]
                          ce qu'il faut joindre à une demande d'aide : versions, mémoire, disque, état des applications, nombre
                          d'erreurs dans leurs journaux. Ni nom, ni adresse, ni domaine, ni mot de passe, ni titre de papier, ni
                          ligne de journal. Montré d'abord, puis enregistré si vous le dites. Rien n'est envoyé.
                          --share : sur une page de la box, pendant 5 minutes, avec un bouton pour le copier.
EOF
      else cat <<'EOT'
box report [--out FILE | --share]
                          what to join to a request for help: versions, memory, disk, state of the applications, number of
                          errors in their logs. No name, address, domain, password, paper title or line of a log.
                          It is shown first, then saved if you say so. Nothing is sent.
                          --share: on a page of the box, for 5 minutes, with a button to copy it.
EOT
      fi; exit 0 ;;
    *) say 'box report [--out FILE]' >&2; exit 2 ;;
  esac
done

# is REGEX VALUE: the value if all of it has that shape, « ? » otherwise.
is() { if [[ ${2:-} =~ ^($1)$ ]] && [ "${#2}" -le 40 ]; then printf '%s' "$2"; else printf '?'; fi; }
NUM='[0-9]+' VER='v?[0-9]+(\.[0-9]+){1,3}(-(alpha|beta|rc)[0-9.]*)?'
value() { { sed -n "s/^$1=//p" "$2" 2>/dev/null || true; } | head -1 | tr -d "\"'"; }
yes_no() { if "$@" >/dev/null 2>&1; then echo yes; else echo no; fi; }
line() { printf '%-26s %s\n' "$1" "$2"; }

system() {
  echo "[machine]"
  line system "$(is '[a-z]+' "$(value ID /etc/os-release)") $(is '[0-9.]+' "$(value VERSION_ID /etc/os-release)")"
  local k; k=$(uname -r 2>/dev/null || true); [[ $k =~ ^[0-9]+\.[0-9]+(\.[0-9]+)? ]] && k=${BASH_REMATCH[0]} || k="?"   # the rest may hold a name
  line kernel "$k $(is 'x86_64|aarch64|armv7l|riscv64' "$(uname -m 2>/dev/null || true)")"
  line "virtual machine" "$(is 'none|kvm|qemu|vmware|oracle|microsoft|xen|lxc|docker|wsl|amazon|parallels|bhyve|apple' "$(systemd-detect-virt 2>/dev/null || true)")"
  line processors "$(is "$NUM" "$(nproc 2>/dev/null || true)")"
  awk '/^(MemTotal|MemAvailable|SwapTotal|SwapFree):/ && $2 ~ /^[0-9]+$/ {sub(":","",$1); printf "%-26s %d MB\n", $1, $2/1024}' /proc/meminfo 2>/dev/null || true
}

disk() { # LABEL FOLDER
  local d=$2 size free used fs
  while [ -n "$d" ] && [ ! -d "$d" ]; do [ "$d" != "${d%/*}" ] || break; d=${d%/*}; done
  read -r size used free < <(timeout 10 df -P -BG -- "${d:-/}" 2>/dev/null | awk 'NR==2 {gsub("G",""); gsub("%",""); print $2, $5, $4}') || true
  fs=$(timeout 10 stat -f -c %T -- "${d:-/}" 2>/dev/null || true)
  line "$1" "$(is "$NUM" "${size:-}") GB, $(is "$NUM" "${free:-}") GB free, $(is "$NUM" "${used:-}")% used, $(is '[a-z0-9]+(/[a-z0-9]+)?' "$fs")"
}

box() {
  echo; echo "[box]"
  local state="$BOX_DIR/state.env" env="$BOX_DIR/.env" data ip
  if [ ! -f "$state" ]; then echo "not installed, or the installation did not finish"; disk "system disk" /; return; fi
  line version "$(is "$VER" "$(value BOX_VERSION "$state")")"
  line "installed on" "$(is '[0-9]{4}-[0-9]{2}-[0-9]{2}' "$(value INSTALLED_AT "$state" | cut -c1-10)")"
  line "own domain" "$(yes_no test -n "$(value BOX_DOMAIN "$env")")"
  line "open to the Internet" "$(yes_no test "$(value BOX_PUBLIC "$env")" = 1)"
  ip=$(value BOX_IP "$env")
  line "address still its own" "$( { ip -4 -o addr show 2>/dev/null || true; } | awk -v ip="$ip" '{sub(/\/.*/, "", $4); n++; if ($4 == ip) ok=1} END {print !n ? "?" : ok ? "yes" : "no"}')"
  disk "system disk" /
  data=$(sed -n 's/^DATA_DIR=//p' "$state" | head -1); data=${data//\\/}
  line "data folder found" "$(yes_no test -e "$data/.hearthold-box")"
  disk "data disk" "$data"
  line "update interrupted" "$(yes_no test -s "$BOX_DIR/.update/phase")"
  line "failed updates kept" "$( { find "$BOX_DIR/.update" -maxdepth 1 -type d -name 'failed-*' 2>/dev/null || true; } | wc -l | tr -d ' ')"
  if [ -s "$BOX_DIR/backup.env" ]; then
    local last; last=$(is "$NUM" "$(cat "$BOX_DIR/backup.last" 2>/dev/null || true)")
    if [ "$last" = '?' ]; then line backup "set up, none done"; else line backup "last one $(( ($(date +%s) - last) / 86400 )) day(s) ago"; fi
  else line backup "not set up"; fi
}

# Known services only: the name of a container added by hand could tell something.
SERVICES="caddy paperless paperless-db paperless-redis paperless-tika paperless-gotenberg radicale actual wallos vaultwarden immich immich-ml immich-db immich-redis adguard tailscale hearthold"
applications() {
  echo; echo "[applications]"
  if ! command -v docker >/dev/null; then echo "Docker is not installed"; return; fi
  if ! timeout 20 docker info >/dev/null 2>&1; then echo "Docker does not answer (or this was not run with sudo)"; return; fi
  line docker "$(is '[0-9.]+' "$(timeout 20 docker version -f '{{.Server.Version}}' 2>/dev/null | sed 's/[^0-9.].*//' || true)")"
  line "docker compose" "$(is '[0-9.]+' "$(timeout 20 docker compose version --short 2>/dev/null | sed 's/^v//; s/[^0-9.].*//' || true)")"
  [ -f "$BOX_DIR/compose.yaml" ] || return 0
  local compose=(docker compose --project-directory "$BOX_DIR" -f "$BOX_DIR/compose.yaml" --env-file "$BOX_DIR/.env") ps
  if ! ps=$(timeout 30 "${compose[@]}" ps -a --format '{{.Service}}|{{.ID}}|{{.State}}|{{.Health}}|{{.ExitCode}}|{{.Image}}' 2>/dev/null); then
    echo "the list of the applications cannot be read"; return
  fi
  echo; printf '%-20s %-11s %-10s %5s %9s %4s  %-16s %s\n' SERVICE STATE HEALTH EXIT RESTARTS OOM VERSION "ERRORS IN THE LOGS, 24 H"
  local svc id state health code image tag more restarts oom others=0
  while IFS='|' read -r svc id state health code image; do
    [ -n "$svc" ] || continue
    case " $SERVICES " in *" $svc "*) ;; *) others=$((others + 1)); continue ;; esac
    image=${image%@*}; tag=${image##*:}
    more=$(timeout 20 docker inspect -f '{{.RestartCount}} {{.State.OOMKilled}}' "$id" 2>/dev/null || true); restarts=${more%% *}; oom=${more##* }
    [ -n "$health" ] || health=none
    printf '%-20s %-11s %-10s %5s %9s %4s  %-16s %s\n' "$svc" "$(is 'running|exited|restarting|paused|created|dead|removing' "$state")" \
      "$(is 'healthy|unhealthy|starting|none' "$health")" "$(is "$NUM" "$code")" "$(is "$NUM" "$restarts")" "$(case "$oom" in true) echo yes ;; false) echo no ;; *) echo '?' ;; esac)" \
      "$(is "v?[0-9]+(\.[0-9]+){0,3}(-(alpha|beta|rc|vectorchord)[0-9.]*)?" "${tag%-alpine}")" "$(errors "$svc" "${compose[@]}")"
  done <<< "$ps"
  [ "$others" = 0 ] || echo "and $others container(s) that the box did not make"
}

# How many lines look like errors, then how many match causes known here. The lines themselves stay on the machine.
errors() { # SERVICE COMPOSE…
  local svc=$1 n; shift
  n=$(timeout 40 "$@" logs --no-color --no-log-prefix --since 24h "$svc" 2>/dev/null < /dev/null | awk '
    { l = tolower($0) }
    l ~ /(^|[^a-z])(error|fatal|panic|critical|exception)([^a-z]|$)/ { e++ }
    l ~ /no space left on device/ { c["disk full"]++ }
    l ~ /out of memory|cannot allocate memory|oom-?kill/ { c["memory"]++ }
    l ~ /permission denied|operation not permitted/ { c["permission"]++ }
    l ~ /read-only file system/ { c["read-only disk"]++ }
    l ~ /input\/output error/ { c["disk error"]++ }
    l ~ /database is locked/ { c["database locked"]++ }
    l ~ /connection refused|econnrefused/ { c["connection refused"]++ }
    l ~ /timed out|timeout/ { c["timeout"]++ }
    l ~ /no such host|name or service not known|enotfound|temporary failure in name resolution/ { c["name not found"]++ }
    l ~ /certificate/ && l ~ /expired|invalid|unknown authority|failed/ { c["certificate"]++ }
    END { printf "%d", e; for (k in c) printf ", %s: %d", k, c[k] }') || n='?'
  printf '%s' "$n"
}

report() {
  echo "Hearthold box report, $(date -u +%Y-%m-%d)"
  echo "No name, address, domain, password, paper title or line of a log is in it. « ? »: unknown, or not a value expected here."
  echo; system; box; applications
}

# The same text for a French household, made after the rules above: only words of this file are replaced. The English name of
# each line stays, for those who help.
french() {
  # shellcheck disable=SC1112  # French apostrophes
  awk '
    function pad(s, n,   c) { c = s; gsub(/[\200-\277]/, "", c); n -= length(c); while (n-- > 0) s = s " "; return s }
    BEGIN {
      split("system=système|kernel=noyau|virtual machine=machine virtuelle|processors=processeurs|MemTotal=mémoire|MemAvailable=mémoire libre|SwapTotal=mémoire sur disque|SwapFree=mémoire sur disque, libre|version=version de la box|installed on=installée le|own domain=domaine à elle|open to the Internet=ouverte à Internet|address still its own=adresse toujours bonne|system disk=disque du système|data folder found=dossier des données trouvé|data disk=disque des données|update interrupted=mise à jour interrompue|failed updates kept=mises à jour ratées|backup=sauvegarde|docker=Docker|docker compose=Docker Compose", l, "|")
      for (i in l) { p = index(l[i], "="); name[substr(l[i], 1, p - 1)] = substr(l[i], p + 1) }
      whole["not installed, or the installation did not finish"] = "pas installée, ou installation pas terminée"
      whole["Docker is not installed"] = "Docker n’est pas installé"
      whole["Docker does not answer (or this was not run with sudo)"] = "Docker ne répond pas (ou commande lancée sans sudo)"
      whole["the list of the applications cannot be read"] = "la liste des applications ne peut pas être lue"
    }
    NR == 1 { print "Rapport de la box Hearthold (box report), " $NF; next }
    NR == 2 { print "Ni nom, ni adresse, ni domaine, ni mot de passe, ni titre de papier, ni ligne de journal. « ? » : inconnu, ou valeur inattendue."; next }
    /^\[/ { print; if ($0 == "[applications]") table = 1; next }
    $0 in whole { print whole[$0]; next }
    /^SERVICE / { print; services = 1; next }
    /^and [0-9]+ container/ { print "et " $2 " conteneur(s) que la box n’a pas faits (containers not made by the box)"; next }
    services { print; next }
    { label = substr($0, 1, 26); sub(/ +$/, "", label); value = substr($0, 28)
      if (!(label in name)) { print; next }
      if (value == "yes") value = "oui"; else if (value == "no") value = "non"
      gsub(/ GB free/, " Go libres", value); gsub(/ GB/, " Go", value); gsub(/ MB/, " Mo", value); gsub(/% used/, " % occupés", value)
      if (label == "backup") { if (value == "not set up") value = "pas réglée"; else if (value == "set up, none done") value = "réglée, aucune faite"; else if (value ~ /^last one/) value = "la dernière il y a " substr(value, 10) }
      sub(/ day\(s\) ago$/, " jour(s)", value)
      print pad(name[label] " [" label "]", 48) " " value }
    END { if (services) print "\nPour lire ce tableau : running = en marche, exited = arrêtée, healthy = en bonne santé ; EXIT = code de sortie ; RESTARTS = redémarrages ; OOM = arrêtée par manque de mémoire ; la fin = nombre d’erreurs dans les journaux en 24 h." }'
}
TEXT=$(report)
# On a machine in a bad state, the English text rather than none.
if [ "$MSG_LANG" = fr ] && translated=$(printf '%s\n' "$TEXT" | french); then TEXT=$translated; fi
printf '%s\n' "$TEXT"
if [ "$ASK" = 1 ]; then
  [ -t 0 ] && [ -t 1 ] || exit 0   # box report > file, or a pipe: already where it was wanted
  OUT="$PWD/hearthold-box-report.txt"
  t '\nNothing has been sent. Read it, then save it in %s? [y/N] ' "$OUT" >&2; read -r answer || answer=""
  case "$answer" in [yYoO]*) ;; *) say 'not saved' >&2; exit 0 ;; esac
fi
# Never over an existing file, nor through a link: this usually runs as root in someone's folder.
( set -C; umask 077; printf '%s\n' "$TEXT" > "$OUT" ) 2>/dev/null || { say 'cannot write %s (it exists already, or the folder is closed): box report --out ANOTHER-FILE' "$OUT" >&2; exit 1; }
if [ "$(id -u)" = 0 ] && [[ ${SUDO_UID:-} =~ ^[0-9]+$ ]]; then chown -h "$SUDO_UID:${SUDO_GID:-$SUDO_UID}" "$OUT"; fi
t '\nSaved in %s. You can join it to a request for help.\n' "$OUT" >&2
