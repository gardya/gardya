#!/usr/bin/env bash
# Hearthold box: household applications and Hearthold on one machine, in one command.
#   sudo ./install.sh                      questions, then installation
#   sudo ./install.sh --yes                default answers (installs Docker if missing)
#   ./install.sh --dry-run --install-dir /tmp/box --ip 192.168.1.10    files only, no Docker, no root
# Re-running it is safe: secrets, data, settings and the Hearthold configuration already there are kept.
set -euo pipefail
umask 077

HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
# shellcheck source=box/lib/i18n.sh
. "$HERE/lib/i18n.sh"; load_lang
INSTALL_DIR=/opt/hearthold-box
# Empty: not given on the command line, so taken from the box already installed, else the default (see remember).
DATA_DIR=""
DOMAIN=""
LOCAL_NAME=""   # not NAME: /etc/os-release, read below, sets that one
PUBLIC=""
WAS_PUBLIC=""
MARKER=.hearthold-box     # marks a data folder made by the box: uninstall --purge deletes nothing elsewhere
BOX_LANG=""
BOX_IP=""
YES=0
DRY=0
INSTALL_DOCKER=ask
HEARTHOLD_IMAGE=""
DEFAULT_APPS="radicale actual wallos vaultwarden immich"
# Only when asked for: AdGuard (a home whose DNS stops has no Internet) and Tailscale (a third party, and a door to the outside)
OPTIONAL_APPS="$DEFAULT_APPS adguard tailscale"
APPS="paperless $DEFAULT_APPS"   # Paperless is always there; --apps chooses among the others
HEARTHOLD_UID=1000        # user « node » of the Hearthold image
RADICALE_UID=2999         # user « radicale » of the Radicale image
# Applications behind Caddy: name, port without a domain, sub-domain with one, upstream.
APP_TABLE="paperless 8443 paperless paperless:8000
hearthold 8444 hearthold hearthold:8765
radicale 8445 cal radicale:5232
actual 8446 budget actual:5006
wallos 8447 subs wallos:80
immich 8448 photos immich:2283
vaultwarden 8449 vault vaultwarden:80
adguard 8450 dns adguard:80"

usage() {
  sed -n '2,6p' "$0" | sed 's/^# \{0,1\}//'
  if [ "$MSG_LANG" = fr ]; then cat <<'EOF'
Options :
  --yes                  réponses proposées d'office, aucune question
  --data-dir DIR         où vont les données (d'office /srv/hearthold-box)
  --domain NAME          votre nom de domaine (certificats HTTPS de Let's Encrypt) ; sans lui : certificats locaux
  --name NAME            la box répond aussi à NAME.local, qui reste valable si son adresse change (« none » : l'enlever) ; à l'essai
  --local                revient au réseau de la maison seulement, après --public
  --public               répond aussi hors du réseau de la maison (d'office : réseau de la maison seulement, même avec un domaine)
  --lang fr|en           langue des messages et des types de documents de départ (d'office : celle du système)
  --apps LIST            applications en plus de Paperless, parmi radicale,actual,wallos,vaultwarden,immich,adguard,tailscale (d'office : toutes sauf adguard et tailscale, immich seulement à partir de 8 Go de mémoire ; « none » pour aucune)
  --no-install-docker    n'installe jamais Docker (s'arrête s'il manque)
  --dry-run              écrit seulement les fichiers (sans administrateur ni Docker) ; avec --install-dir et --ip
  --install-dir DIR      où vont les fichiers de la box (d'office /opt/hearthold-box)
  --ip ADDRESS           adresse de la box sur le réseau de la maison (d'office : trouvée toute seule)
  --hearthold-image IMAGE   image de Hearthold à utiliser à la place de celle prévue (essais)
EOF
  else cat <<'EOF'
Options:
  --yes                  default answers, no questions
  --data-dir DIR         where the data goes (default /srv/hearthold-box)
  --domain NAME          your own domain (HTTPS certificates from Let's Encrypt); without it: local certificates
  --name NAME            the box also answers to NAME.local, which stays right when its address changes (« none »: take it away); on trial
  --local                back to the local network only, after --public
  --public               also answer outside the local network (default: local network only, even with a domain)
  --lang fr|en           language of the messages and of the starter document types (default: from the system locale)
  --apps LIST            applications besides Paperless, among radicale,actual,wallos,vaultwarden,immich,adguard,tailscale (default: all but adguard and tailscale, immich on 8 GB machines only; « none » for none)
  --no-install-docker    never install Docker (stop if it is missing)
  --dry-run              write the files only (no root, no Docker); with --install-dir and --ip
  --install-dir DIR      where the box files go (default /opt/hearthold-box)
  --ip ADDRESS           address of the box on the local network (default: detected)
  --hearthold-image IMAGE   Hearthold image to use instead of the pinned one (tests)
EOF
  fi
}

while [ $# -gt 0 ]; do
  case "$1" in
    --yes|-y) YES=1 ;;
    --dry-run) DRY=1 ;;
    --data-dir) DATA_DIR=${2:?}; shift ;;
    --install-dir) INSTALL_DIR=${2:?}; shift ;;
    --domain) DOMAIN=${2:?}; shift ;;
    --name) LOCAL_NAME=${2:?}; shift ;;
    --public) PUBLIC=1 ;;
    --local) PUBLIC=0 ;;
    --lang) BOX_LANG=${2:?}; load_lang "$BOX_LANG"; shift ;;
    --apps) APPS_OPT=${2:?}; shift ;;
    --ip) BOX_IP=${2:?}; shift ;;
    --no-install-docker) INSTALL_DOCKER=no ;;
    --hearthold-image) HEARTHOLD_IMAGE=${2:?}; shift ;;
    -h|--help) usage; exit 0 ;;
    *) say 'unknown option: %s' "$1" >&2; usage >&2; exit 2 ;;
  esac
  shift
done

# shellcheck disable=SC2086  # splitting on dots is the point
valid_ipv4() { local IFS=. o; set -- $1; [ $# = 4 ] || return 1; for o; do case "$o" in ''|*[!0-9]*) return 1 ;; esac; [ "$o" -le 255 ] || return 1; done; }
valid_domain() { printf '%s' "$1" | grep -Eq '^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$'; }
services_of() { if [ "$1" = immich ]; then echo "immich immich-ml immich-db immich-redis"; else echo "$1"; fi; }
enabled() { [ "$1" = hearthold ] || case " $APPS " in *" $1 "*) return 0 ;; *) return 1 ;; esac; }
choose_apps() {
  [ -z "${APPS_OPT:-}" ] && return 0
  APPS=paperless
  local a
  for a in $(printf '%s' "$APPS_OPT" | tr ',' ' '); do
    case "$a" in none|paperless) ;; radicale|actual|wallos|vaultwarden|immich|adguard|tailscale) APPS="$APPS $a" ;; *) die '--apps: unknown application « %s » (radicale, actual, wallos, vaultwarden, immich, adguard, tailscale)' "$a" ;; esac
  done
}
absolute_dir() { case "$1" in /*) [ "$1" != / ] ;; *) return 1 ;; esac; }
ask_yn() { # question default(y|n) → 0 for yes
  local q=$1 def=$2 a choice
  if [ "$YES" = 1 ] || [ ! -t 0 ]; then [ "$def" = y ]; return; fi
  if [ "$def" = y ]; then choice=$(t 'Y/n'); else choice=$(t 'y/N'); fi
  read -r -p "$(t "$q") [$choice] " a || a=""
  a=${a:-$def}; case "$a" in [oOyY]*) return 0 ;; *) return 1 ;; esac
}
compose() { docker compose --project-directory "$INSTALL_DIR" -f "$INSTALL_DIR/compose.yaml" --env-file "$INSTALL_DIR/.env" "$@"; }

# ---------------------------------------------------------------- 1. host checks (nothing is changed before they pass)
check_host() {
  step 'Checking the machine'
  [ "$(id -u)" = 0 ] || die 'run it as root: sudo %s' "$0"
  take_lock
  [ -r /etc/os-release ] || die 'unknown system: Debian 12/13 or Ubuntu 22.04/24.04 expected'
  # shellcheck disable=SC1091
  . /etc/os-release
  local major=${VERSION_ID%%.*}
  case "${ID:-}" in
    debian) [ "${major:-0}" -ge 12 ] 2>/dev/null || die '%s is too old: Debian 12 or later' "$PRETTY_NAME" ; say 'system: %s' "$PRETTY_NAME" ;;
    ubuntu) [ "${major:-0}" -ge 22 ] 2>/dev/null || die '%s is too old: Ubuntu 22.04 or later' "$PRETTY_NAME" ; say 'system: %s' "$PRETTY_NAME" ;;
    *) case " ${ID_LIKE:-} " in
         *" debian "*|*" ubuntu "*) warn '%s is not tested (Debian 12+ or Ubuntu 22.04+ are)' "$PRETTY_NAME"; ask_yn 'Continue anyway?' n || exit 1 ;;
         *) die '%s is not supported: Debian 12+ or Ubuntu 22.04+' "$PRETTY_NAME" ;;
       esac ;;
  esac
  case "$(uname -m)" in x86_64|aarch64) say 'architecture: %s' "$(uname -m)" ;; *) die 'architecture %s is not supported (amd64 or arm64)' "$(uname -m)" ;; esac

  local ram_mb need=3072
  ram_mb=$(awk '/^MemTotal:/ {print int($2/1024)}' /proc/meminfo)
  [ "$ram_mb" -ge 1800 ] || die '%s MB of memory: 2 GB at least, 3 GB with Paperless' "${ram_mb}"
  [ "$ram_mb" -ge $((need - 300)) ] || warn '%s MB of memory, %s MB advised with Paperless: it will be slow' "${ram_mb}" "${need}"
  say 'memory: %s MB' "${ram_mb}"
  check_immich "$ram_mb"

  check_disk
  check_ports
  check_docker
  if command -v timedatectl >/dev/null && [ "$(timedatectl show -p NTPSynchronized --value 2>/dev/null)" != yes ]; then
    warn 'the clock is not synchronised (timedatectl): certificates and two-factor codes need the right time'
  fi
}

# Photos need more than the rest: 6 GB for Immich alone, and a processor with the x86-64-v2 instructions (about 2012).
check_immich() {
  enabled immich || return 0
  local why=""
  if [ "$(uname -m)" = x86_64 ] && ! { grep -qw sse4_2 /proc/cpuinfo && grep -qw popcnt /proc/cpuinfo; }; then why=$(t 'this processor is too old for it')
  elif [ -z "${APPS_OPT:-}" ] && [ "$1" -lt 7600 ]; then why=$(t '8 GB of memory are advised with it, this machine has %s MB' "$1"); fi
  if [ -z "${APPS_OPT:-}" ] && [ -n "$why" ]; then  # not asked for: left out rather than a slow box
    APPS=${APPS% immich}
    say 'photos (Immich): not installed, %s (to have them anyway: --apps %s,immich)' "$why" "$(printf '%s' "${APPS#paperless }" | tr ' ' ',')"
  elif [ -n "$why" ]; then die 'Immich: %s' "$why"
  elif [ "$1" -lt 5800 ]; then warn '%s MB of memory: Immich needs 6 GB, it may be slow or stop' "$1"; fi
}

# Pages Paperless reads at the same time: one per core if left alone, whatever the memory. Measured, 60 scanned pages: up to 290 MB
# per page read at the same time; the rest of the box takes 1.8 GB (5 GB with photos being imported).
ocr_tasks() { # CORES MEMORY-IN-MB
  local reserve=2000 n; if enabled immich; then reserve=5000; fi
  n=$((($2 - reserve) / 300)); [ "$n" -le "$1" ] || n=$1; [ "$n" -ge 1 ] || n=1; echo "$n"
}

# One command at a time on the box: installation, backup or update (which runs this script itself, lock held).
take_lock() {
  [ "${BOX_LOCK_HELD:-}" != 1 ] || return 0
  exec 9> /run/hearthold-box.lock
  flock -n 9 || die 'another command is working on the box (installation, backup or update)'
  [ ! -s "$INSTALL_DIR/.update/phase" ] || die 'an update of the box was interrupted: run « sudo box update » first, it puts the box back in order'
}

# Version of this folder: written in the archive of a release, else the one of the repository.
version() { if [ -s "$HERE/VERSION" ]; then head -1 "$HERE/VERSION"; else sed -nE 's/^  "version": "([^"]+)".*/\1/p' "$HERE/../package.json" 2>/dev/null | head -1; fi; }

existing_parent() { local d=$1; while [ ! -e "$d" ]; do d=$(dirname "$d"); done; printf '%s' "$d"; }

# A data folder that already holds something not made by the box gets a « hearthold-box » subfolder: the box
# never mixes its files with others, and « box uninstall --purge » only ever deletes inside a folder it marked.
own_data_dir() {
  absolute_dir "$DATA_DIR" || die '--data-dir must be an absolute path other than /'
  DATA_DIR=${DATA_DIR%/}
  if [ -d "$DATA_DIR" ] && [ ! -e "$DATA_DIR/$MARKER" ] && { [ -n "$(ls -A "$DATA_DIR" 2>/dev/null)" ] || mountpoint -q "$DATA_DIR" 2>/dev/null; }; then
    DATA_DIR="$DATA_DIR/hearthold-box"
    say 'the data folder already holds other files or is a whole disk: the box uses %s' "$DATA_DIR"
    if [ -d "$DATA_DIR" ] && [ ! -e "$DATA_DIR/$MARKER" ] && [ -n "$(ls -A "$DATA_DIR" 2>/dev/null)" ]; then
      die '%s already exists and was not made by the box: choose another --data-dir' "$DATA_DIR"
    fi
  fi
}

own_install_dir() {
  absolute_dir "$INSTALL_DIR" || die '--install-dir must be an absolute path other than /'
  INSTALL_DIR=${INSTALL_DIR%/}
  # An installation stopped early (name refused, Ctrl+C) is known by its first secret, whatever it wrote next: go on.
  local others; others=$(find "$INSTALL_DIR" -mindepth 1 -maxdepth 1 ! -name avahi-daemon.conf.before -printf '%f\n' 2>/dev/null) || true
  [ ! -e "$INSTALL_DIR/secrets/paperless_db_password" ] || others=""
  if [ -n "$others" ] && [ ! -e "$INSTALL_DIR/state.env" ]; then
    die '%s already holds files not made by the box: choose another --install-dir' "$INSTALL_DIR"
  fi
}

# Settings of the box already installed, for the options not given this time. .env holds them (and no secret).
PREVIOUS_DATA=""
CAL_USER=""
remember() {
  local f="$INSTALL_DIR/.env" ip addrs
  if [ -f "$f" ]; then
    PREVIOUS_DATA=$(setting DATA_DIR)
    [ -n "$DATA_DIR" ] || DATA_DIR=$PREVIOUS_DATA
    [ -n "$DOMAIN" ] || DOMAIN=$(setting BOX_DOMAIN)
    [ -n "$LOCAL_NAME" ] || LOCAL_NAME=$(setting BOX_NAME)
    [ -n "$BOX_LANG" ] || { BOX_LANG=$(setting BOX_LANG); load_lang "$BOX_LANG"; }
    [ -n "${APPS_OPT:-}" ] || APPS_OPT=$(setting COMPOSE_PROFILES)
    WAS_PUBLIC=$(setting BOX_PUBLIC)
    if [ -z "$PUBLIC" ]; then
      PUBLIC=$(setting BOX_PUBLIC)
      # Installed by a version that did not write it: the Caddyfile tells.
      if [ -z "$PUBLIC" ] && [ -f "$INSTALL_DIR/caddy/Caddyfile" ]; then
        if grep -q 'import local_only' "$INSTALL_DIR/caddy/Caddyfile"; then PUBLIC=0; else PUBLIC=1; fi
      fi
    fi
    if [ -z "$BOX_IP" ]; then  # kept while it is still an address of this machine, else found again
      ip=$(setting BOX_IP)
      addrs=$(ip -4 -o addr show 2>/dev/null | awk '{sub(/\/.*/, "", $4); print $4}') || addrs=""
      if [ -z "$addrs" ] || printf '%s\n' "$addrs" | grep -qxF -- "$ip"; then BOX_IP=$ip; else say '%s is no longer an address of this machine' "$ip"; fi
    fi
    # The household account keeps its name whatever the language: phones, Wallos and hearthold.json use it.
    [ ! -f "$INSTALL_DIR/state.env" ] || CAL_USER=$(sed -n 's/^CAL_USER=//p' "$INSTALL_DIR/state.env" | head -1)
    say 'box already installed: its settings are kept, except those given now'
  fi
  [ "$DOMAIN" != none ] || DOMAIN=""
  [ "$LOCAL_NAME" != none ] || LOCAL_NAME=""
  DATA_DIR=${DATA_DIR:-/srv/hearthold-box}; PUBLIC=${PUBLIC:-0}
  case "$DATA_DIR" in *[\'\"\`\$\#\\:]*|*$'\n'*) die '--data-dir: quotes, $, #, :, backslashes and line breaks are not accepted' ;; esac
}
setting() { sed -n "s/^$1=//p" "$INSTALL_DIR/.env" | head -1; }

# A box in use never starts again on an empty folder: its data must be where it was, or have been moved by hand.
check_previous_data() {
  [ -n "$PREVIOUS_DATA" ] && [ -s "$INSTALL_DIR/secrets/paperless_chat_ro" ] || return 0
  [ ! -e "$DATA_DIR/$MARKER" ] && [ ! -e "$DATA_DIR/hearthold-box/$MARKER" ] || return 0
  [ "$DATA_DIR" = "$PREVIOUS_DATA" ] && die 'the data of the box is not in %s any more: is its disk mounted?' "$DATA_DIR"
  die 'the data of the box is in %s: stop it (box down), move that folder (with its %s file) to %s, then run this again' "$PREVIOUS_DATA" "$MARKER" "$DATA_DIR"
}

# The databases need a Linux disk of this machine: owners and locks do not exist, or not reliably, on a network share or a
# Windows disk, and the data ends up damaged. Said here rather than by an application that does not start.
check_disk_type() { # EXISTING FOLDER
  local type why
  type=$(stat -f -c %T "$1" 2>/dev/null) || type=unknown
  case "$type" in
    ext2/ext3|ext4|xfs|btrfs|zfs|f2fs|bcachefs) return 0 ;;
    tmpfs|ramfs) why=$(t 'in memory only (%s): everything would be lost when the machine stops' "$type") ;;
    # 7366746e: the ntfs3 driver of Linux, that stat has no name for
    nfs*|smb*|cifs|fuse*|msdos|exfat|ntfs*|*7366746e*|v9fs|ceph|afs|vboxsf|vmhgfs) why=$(t 'on a network share, a Windows disk, or a shared or pooled folder (%s): the databases would be damaged' "$type") ;;
    *) if ! enabled immich; then warn '%s is on a kind of disk that is not tested (%s)' "$DATA_DIR" "$type"; return 0; fi
       why=$(t 'on a kind of disk the photos (Immich) refuse (%s)' "$type") ;;
  esac
  # A box already there must still be repaired and updated.
  if [ -e "$DATA_DIR/$MARKER" ]; then warn '%s is %s. Move it to a Linux disk of this machine' "$DATA_DIR" "$why"; return 0; fi
  die '%s is %s. Choose a folder on a disk of this machine in ext4, btrfs or xfs with --data-dir (a NAS or a USB disk is fine for « box backup »)' "$DATA_DIR" "$why"
}
check_disk() {
  check_previous_data
  own_data_dir
  local p avail_gb fs root_fs
  p=$(existing_parent "$DATA_DIR")
  avail_gb=$(df -P -BG "$p" | awk 'NR==2 {gsub("G","",$4); print $4}')
  fs=$(df -P "$p" | awk 'NR==2 {print $1}')
  root_fs=$(df -P / | awk 'NR==2 {print $1}')
  if [ "$fs" = "$root_fs" ] && [ "$avail_gb" -lt 100 ] && [ ! -e "$DATA_DIR/$MARKER" ]; then
    warn '%s is on the system disk with %s GB free: papers and photos will fill it' "$DATA_DIR" "${avail_gb}"
    local others
    others=$(df -P -BG -x tmpfs -x devtmpfs -x overlay -x squashfs -x efivarfs 2>/dev/null | awk -v r="$root_fs" -v free="$(t 'GB free')" 'NR>1 && $1!=r && $6!="/" && $6!~"^/boot" {gsub("G","",$4); print $6" ("$4" "free")"}')
    if [ -n "$others" ]; then
      say 'Other disks:'; printf '  %s\n' "$others" | nl -w2 -s'. '
      if [ "$YES" = 0 ] && [ -t 0 ]; then
        local n mount
        while :; do   # a mistyped answer is asked again
          read -r -p "$(t 'Number of the disk to use, or Enter to keep %s: ' "$DATA_DIR")" n || n=""
          [ -n "$n" ] || break
          mount=""; if [[ $n =~ ^[1-9][0-9]?$ ]]; then mount=$(printf '%s\n' "$others" | sed -n "${n}p" | awk '{print $1}'); fi
          [ -z "$mount" ] || break
          say 'no disk number %s' "$n"
        done
        if [ -n "$n" ]; then
          DATA_DIR="$mount/hearthold-box"; own_data_dir; say 'data: %s' "$DATA_DIR"
          p=$(existing_parent "$DATA_DIR"); avail_gb=$(df -P -BG "$p" | awk 'NR==2 {gsub("G","",$4); print $4}')
        fi
      fi
    fi
  fi
  check_disk_type "$p"
  local need=20; [ ! -e "$DATA_DIR/$MARKER" ] || need=2   # already installed: a box filled over the years must still be repaired and updated
  [ "$avail_gb" -ge "$need" ] || die '%s GB free for %s: %s GB at least. Free some space, or choose a folder on another disk with --data-dir' "${avail_gb}" "$DATA_DIR" "$need"
  say 'data: %s (%s GB free)' "$DATA_DIR" "${avail_gb}"
}

# Ports the box listens on: with a domain everything goes through 443, without one each application chosen has its own.
box_ports() {
  local name port _
  printf '80 443'
  [ -z "$DOMAIN" ] || return 0
  while read -r name port _; do if enabled "$name"; then printf ' %s' "$port"; fi; done <<< "$APP_TABLE"
}

check_ports() {
  local p line ports; ports=$(box_ports)
  for p in $ports; do
    # Only a listener on the box's address or on all addresses gets in the way (Caddy listens on $BOX_IP only).
    line=$(ss -Hltnp "sport = :$p" 2>/dev/null | awk -v ip="$BOX_IP" '{a=$4; sub(/:[0-9]+$/, "", a)} a=="0.0.0.0" || a=="*" || a=="[::]" || a==ip' | head -1)
    if [ -n "$LOCAL_NAME" ] && [ -z "$line" ]; then line=$(ss -Hltnp "sport = :$p" 2>/dev/null | head -1); fi   # it listens on every address
    [ -z "$line" ] && continue
    case "$line" in *docker-proxy*) [ -f "$INSTALL_DIR/.env" ] && continue ;; esac   # our own Caddy, on a re-run
    die 'port %s is already used (%s): the box needs %s. Stop that program, or take a machine that does nothing else' "$p" "$(printf '%s' "$line" | grep -o 'users:(("[^"]*' | cut -d'"' -f2)" "$ports"
  done
  if enabled adguard; then  # DNS, over UDP and TCP. The resolver of Debian and Ubuntu listens on 127.0.0.53 only: not in the way.
    line=$(ss -Hlntup "sport = :53" 2>/dev/null | awk -v ip="$BOX_IP" '{a=$5; sub(/:[0-9]+$/, "", a)} a=="0.0.0.0" || a=="*" || a=="[::]" || a==ip' | grep -v docker-proxy | head -1 || true)
    [ -z "$line" ] || die 'port 53 is already used (%s): AdGuard needs it. Stop that DNS server, or leave AdGuard out (--apps)' "$(printf '%s' "$line" | grep -o 'users:(("[^"]*' | cut -d'"' -f2)"
  fi
  say 'ports %s: free' "$ports"
}

check_docker() {
  if command -v docker >/dev/null && docker compose version >/dev/null 2>&1; then say 'docker: %s, %s' "$(docker --version | cut -d, -f1)" "$(docker compose version --short)"; return; fi
  [ "$INSTALL_DOCKER" = no ] && die 'Docker with the compose plugin is needed: https://docs.docker.com/engine/install/'
  ask_yn "Docker is not installed. Install it from Docker's official repository?" y || die 'Docker is needed: https://docs.docker.com/engine/install/'
  install_docker
}

docker_failed() { die 'Docker could not be installed: see the message above. Check that this machine has Internet, then run the same command again'; }
install_docker() {
  step 'Installing Docker (official repository)'
  # shellcheck disable=SC1091
  . /etc/os-release
  local distro=$ID; case " ${ID_LIKE:-} " in *" ubuntu "*) distro=ubuntu ;; esac
  # No question from the packages (Ubuntu asks which services to restart, on a screen nobody sees here), and a new machine
  # may be installing its own updates: wait for it.
  local -x DEBIAN_FRONTEND=noninteractive
  local apt=(apt-get -qq -o DPkg::Lock::Timeout=600)
  "${apt[@]}" update || docker_failed
  "${apt[@]}" install -y ca-certificates curl >/dev/null || docker_failed
  install -m 0755 -d /etc/apt/keyrings
  curl -fsSL "https://download.docker.com/linux/$distro/gpg" -o /etc/apt/keyrings/docker.asc || docker_failed
  chmod a+r /etc/apt/keyrings/docker.asc
  printf 'deb [arch=%s signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/%s %s stable\n' \
    "$(dpkg --print-architecture)" "$distro" "${UBUNTU_CODENAME:-$VERSION_CODENAME}" > /etc/apt/sources.list.d/docker.list
  chmod 644 /etc/apt/sources.list.d/docker.list
  "${apt[@]}" update || docker_failed
  "${apt[@]}" install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin >/dev/null || docker_failed
  systemctl enable --now docker >/dev/null 2>&1 || true
  docker compose version >/dev/null || die 'Docker was installed but « docker compose » does not work'
}

# ---------------------------------------------------------------- 2. settings
settings() {
  if [ -z "$BOX_LANG" ]; then case "${LC_ALL:-${LANG:-}}" in fr*) BOX_LANG=fr ;; *) BOX_LANG=en ;; esac; fi
  case "$BOX_LANG" in fr*) BOX_LANG=fr ;; *) BOX_LANG=en ;; esac
  TZ_NAME=$( { timedatectl show -p Timezone --value 2>/dev/null || cat /etc/timezone 2>/dev/null || true; } | head -1)
  TZ_NAME=${TZ_NAME:-UTC}
  if [ -z "$BOX_IP" ]; then BOX_IP=$( { ip -4 route get 1.1.1.1 2>/dev/null || true; } | awk '{for (i=1;i<NF;i++) if ($i=="src") print $(i+1)}' | head -1); fi
  [ -n "$BOX_IP" ] || die 'cannot find the address of this machine on the local network: give it with --ip'
  valid_ipv4 "$BOX_IP" || die '--ip: an IPv4 address is expected, not « %s »' "$BOX_IP"
  if [ -n "$DOMAIN" ]; then
    DOMAIN=$(printf '%s' "$DOMAIN" | tr '[:upper:]' '[:lower:]')
    valid_domain "$DOMAIN" || die '--domain: a domain name is expected (like maison.example.org), not « %s »' "$DOMAIN"
  fi
  if [ "$PUBLIC" = 1 ]; then
    warn '--public: every application but the administration of AdGuard will answer anyone who reaches this machine, from the Internet too if a port is open.'
    warn 'Their passwords and tokens are then all that protects your papers, photos and other data.'
  fi
  choose_apps
  if [ -n "$LOCAL_NAME" ]; then
    LOCAL_NAME=$(printf '%s' "${LOCAL_NAME%.local}" | tr '[:upper:]' '[:lower:]')
    [ -z "$DOMAIN" ] || die '--name is for a box without a domain: choose one of --name and --domain'
    if [ "$LOCAL_NAME" = localhost ] || ! [[ $LOCAL_NAME =~ ^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$ ]]; then die '--name: letters, digits and dashes are expected (like hearthold), not « %s »' "$LOCAL_NAME"; fi
  fi
  if [ -n "$DOMAIN" ]; then URL_HOME="https://$DOMAIN"; else URL_HOME="https://$(host)"; fi
  URL_PAPERLESS=$(app_url paperless); URL_HEARTHOLD="$(app_url hearthold)/mcp"
  URL_RADICALE=$(app_url radicale); URL_ACTUAL=$(app_url actual); URL_WALLOS=$(app_url wallos); URL_IMMICH=$(app_url immich); URL_VAULTWARDEN=$(app_url vaultwarden); URL_ADGUARD=$(app_url adguard)
  if [ -z "$CAL_USER" ]; then if [ "$BOX_LANG" = fr ]; then CAL_USER=famille; else CAL_USER=family; fi; fi
  while read -r name image _; do
    case "$name" in ''|'#'*) continue ;; esac
    printf -v "IMG_$name" '%s' "$image"
  done < "$HERE/versions.lock"
  [ -n "$HEARTHOLD_IMAGE" ] && IMG_HEARTHOLD=$HEARTHOLD_IMAGE
  return 0
}

app_field() { printf '%s\n' "$APP_TABLE" | awk -v n="$1" -v f="$2" '$1==n {print $f}'; }
host() { if [ -n "$LOCAL_NAME" ]; then printf '%s.local' "$LOCAL_NAME"; else printf '%s' "$BOX_IP"; fi; }   # without a domain
sites() { printf 'https://%s:%s' "$BOX_IP" "$1"; [ -z "$LOCAL_NAME" ] || printf ', https://%s.local:%s' "$LOCAL_NAME" "$1"; }   # PORT
app_url() { if [ -n "$DOMAIN" ]; then printf 'https://%s.%s' "$(app_field "$1" 3)" "$DOMAIN"; else printf 'https://%s:%s' "$(host)" "$(app_field "$1" 2)"; fi; }

# ---------------------------------------------------------------- 3. secrets: generated once, files in mode 600, never shown
gen_secret() { # name [bytes]
  local f="$INSTALL_DIR/secrets/$1"
  [ -s "$f" ] && return 0
  head -c "${2:-32}" /dev/urandom | base64 | tr '+/' '-_' | tr -d '=\n' > "$f"
  chmod 600 "$f"
}

secrets() {
  step 'Secrets'
  mkdir -p "$INSTALL_DIR/secrets"; chmod 700 "$INSTALL_DIR/secrets"
  gen_secret paperless_db_password
  gen_secret paperless_secret_key 48
  gen_secret paperless_admin_password 18
  gen_secret hearthold_token
  gen_secret radicale_family_password 18
  gen_secret radicale_hearthold_password
  gen_secret actual_password 18
  gen_secret vaultwarden_admin_token
  if enabled adguard; then gen_secret adguard_password 18; fi
  gen_secret immich_db_password
  gen_secret immich_password 18
  local f
  for f in paperless_chat_ro paperless_deposit immich_api_key llm_key; do [ -e "$INSTALL_DIR/secrets/$f" ] || : > "$INSTALL_DIR/secrets/$f"; done  # filled by the wiring
  chmod 600 "$INSTALL_DIR/secrets/"*
  owned_by_hearthold "$INSTALL_DIR/secrets/hearthold_token" "$INSTALL_DIR/secrets/paperless_chat_ro" "$INSTALL_DIR/secrets/paperless_deposit" "$INSTALL_DIR/secrets/radicale_hearthold_password" "$INSTALL_DIR/secrets/immich_api_key" "$INSTALL_DIR/secrets/llm_key"
  say 'in %s/secrets (mode 600); « sudo box secrets show APP » shows a password' "$INSTALL_DIR"
}

owned_by_hearthold() { [ "$DRY" = 1 ] || chown "$HEARTHOLD_UID:$HEARTHOLD_UID" "$@"; }

# hearthold/ belongs to root alone: root writes there, and would follow a link put by the account that has the uid of the
# Hearthold user (often the first one created on the machine). Up to 0.8 the folder was given to that uid.
root_only() {
  local d="$INSTALL_DIR/hearthold" odd
  [ -d "$d" ] || return 0
  [ "$DRY" = 1 ] || { chown -h root:root "$d"; chown -Rh root:root "$d"; }
  odd=$(find "$d" \( ! -type f ! -type d \) -o \( -type f -links +1 \) | sed -n 1p)
  [ -z "$odd" ] || die '%s is not a plain file: it does not come from the box. Look at it, remove it, then run the same command again' "$odd"
  chmod -R u=rwX,go=rX "$d"   # no secret here, and Hearthold must read it
}

# ---------------------------------------------------------------- 4. files
# The installer stays with the box, for « box apps » and « box setup »: the archive or the clone it came from may be deleted.
keep_installer() {
  local new="$INSTALL_DIR/src.new"
  [ ! "$HERE" -ef "$INSTALL_DIR/src" ] || return 0
  rm -rf -- "${INSTALL_DIR:?}/src.new"; mkdir -m 700 "$new"   # closed while it fills: root runs what is in it
  cp -R "$HERE/install.sh" "$HERE/box" "$HERE/compose.yaml" "$HERE/versions.lock" "$HERE/lib" "$new/"
  version > "$new/VERSION"
  chmod -R u=rwX,go=rX "$new"; chmod 755 "$new/install.sh"   # whatever the folder above hands down (default ACL)
  rm -rf -- "${INSTALL_DIR:?}/src"; mv -T -- "$new" "$INSTALL_DIR/src"
}
render() {
  step 'Files'
  if [ "$DRY" = 0 ] && [ -f "$INSTALL_DIR/.env" ]; then PENDING=1; fi
  root_only
  mkdir -p "$INSTALL_DIR/caddy" "$INSTALL_DIR/home" "$INSTALL_DIR/lib" "$INSTALL_DIR/hearthold/config" "$INSTALL_DIR/radicale"
  # Without the ports of applications left out (or of all of them, with a domain): something else may use them.
  local port unused=(-e "") used; used=" $(box_ports) "
  for port in $(printf '%s\n' "$APP_TABLE" | awk '{print $2}'); do
    case "$used" in *" $port "*) ;; *) unused+=(-e "/:$port:$port\"/d") ;; esac
  done
  sed "${unused[@]}" "$HERE/compose.yaml" > "$INSTALL_DIR/compose.yaml"
  cp "$HERE/versions.lock" "$INSTALL_DIR/versions.lock"
  cp "$HERE/lib/"* "$INSTALL_DIR/lib/"
  cp "$HERE/box" "$INSTALL_DIR/box"; chmod 755 "$INSTALL_DIR/box"
  keep_installer

  cat > "$INSTALL_DIR/.env" <<EOF
# Written by install.sh: no secret here (they are in secrets/). Re-run install.sh rather than editing.
COMPOSE_PROFILES=$(printf '%s' "$APPS" | tr ' ' ',')
DATA_DIR=$DATA_DIR
TZ=$TZ_NAME
BOX_LANG=$BOX_LANG
BOX_IP=$BOX_IP
BOX_DOMAIN=$DOMAIN
BOX_NAME=$LOCAL_NAME
BOX_LISTEN=$([ -z "$LOCAL_NAME" ] || echo 0.0.0.0)
BOX_PUBLIC=$PUBLIC
PAPERLESS_URL=$URL_PAPERLESS
PAPERLESS_TRUSTED_ORIGINS=$(if [ -n "$LOCAL_NAME" ]; then printf 'https://%s:%s' "$BOX_IP" "$(app_field paperless 2)"; else printf '%s' "$URL_PAPERLESS"; fi)
PAPERLESS_ALLOWED_HOSTS=$(printf '%s' "$URL_PAPERLESS" | sed -E 's#^https?://([^:/]+).*#\1#')$([ -z "$LOCAL_NAME" ] || printf ',%s' "$BOX_IP"),paperless,localhost
PAPERLESS_OCR_TASKS=$(ocr_tasks "$(nproc)" "$(awk '/^MemTotal:/ {print int($2/1024)}' /proc/meminfo)")
PAPERLESS_OCR_LANGUAGE=$([ "$BOX_LANG" = fr ] && echo fra+eng || echo eng)
IMG_CADDY=$IMG_CADDY
IMG_POSTGRES=$IMG_POSTGRES
IMG_REDIS=$IMG_REDIS
IMG_PAPERLESS=$IMG_PAPERLESS
IMG_TIKA=$IMG_TIKA
IMG_GOTENBERG=$IMG_GOTENBERG
IMG_RADICALE=$IMG_RADICALE
IMG_ACTUAL=$IMG_ACTUAL
IMG_WALLOS=$IMG_WALLOS
IMG_VAULTWARDEN=$IMG_VAULTWARDEN
IMG_ADGUARD=$IMG_ADGUARD
IMG_TAILSCALE=$IMG_TAILSCALE
IMG_IMMICH=$IMG_IMMICH
URL_VAULTWARDEN=$URL_VAULTWARDEN
IMG_IMMICHML=$IMG_IMMICHML
IMG_IMMICHDB=$IMG_IMMICHDB
IMG_VALKEY=$IMG_VALKEY
IMG_HEARTHOLD=$IMG_HEARTHOLD
EOF

  cat > "$INSTALL_DIR/state.env" <<EOF
BOX_VERSION=$(version)
APPS="$APPS"
DATA_DIR=$(printf %q "$DATA_DIR")
URL_HOME=$URL_HOME
URL_PAPERLESS=$URL_PAPERLESS
URL_HEARTHOLD=$URL_HEARTHOLD
URL_RADICALE=$URL_RADICALE
URL_ACTUAL=$URL_ACTUAL
URL_WALLOS=$URL_WALLOS
URL_IMMICH=$URL_IMMICH
URL_VAULTWARDEN=$URL_VAULTWARDEN
URL_ADGUARD=$URL_ADGUARD
CAL_USER=$CAL_USER
BOX_LANG=$BOX_LANG
INSTALLED_AT=$(date -u +%Y-%m-%dT%H:%M:%SZ)
EOF

  if [ -n "$DOMAIN" ]; then
    cat > "$INSTALL_DIR/caddy/Caddyfile" <<EOF
# Written by install.sh. Certificates from Let's Encrypt: the names must point to this box and port 80 be reachable
# (it only serves the certificate challenge and the redirect to HTTPS).
$(test_authority)
$(local_only_snippet)
$DOMAIN {
$(local_only_import)
	root * /srv/home
	@pair path /pair/*
	root @pair /srv
	header @pair Cache-Control no-store
	header @pair Referrer-Policy no-referrer
	header @pair Content-Security-Policy "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; frame-ancestors 'none'"
	@profile path /pair/*/*.mobileconfig
	header @profile Content-Type application/x-apple-aspen-config
	file_server
}
$(app_sites)
EOF
  else
    cat > "$INSTALL_DIR/caddy/Caddyfile" <<EOF
# Written by install.sh. No domain: certificates from the box's own authority (tls internal); its root
# certificate is offered on the home page, to install once on each device.
{
	skip_install_trust
	default_sni $BOX_IP
}
$(local_only_snippet)
$(sites 443), https://localhost:443 {
$(local_only_import)
	tls internal
	root * /srv/home
	@authority path /hearthold-box-root.crt
	header @authority Content-Type application/x-x509-ca-cert
	@pair path /pair/*
	root @pair /srv
	header @pair Cache-Control no-store
	header @pair Referrer-Policy no-referrer
	header @pair Content-Security-Policy "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; frame-ancestors 'none'"
	@profile path /pair/*/*.mobileconfig
	header @profile Content-Type application/x-apple-aspen-config
	file_server
}
$(app_sites)
EOF
  fi
  render_home

  # Blocks of the Hearthold configuration that only the box knows; merged by « hearthold init --extra ».
  # written.json: these blocks as last merged into the configuration, so that addresses written by the box follow a new one
  # and those changed by hand stay. Made here from the last extra.json, then kept up to date by « box-wire config ».
  if [ -s "$INSTALL_DIR/hearthold/extra.json" ] && [ ! -e "$INSTALL_DIR/hearthold/written.json" ]; then cp -p "$INSTALL_DIR/hearthold/extra.json" "$INSTALL_DIR/hearthold/written.json"; fi
  render_extra > "$INSTALL_DIR/hearthold/extra.json"
  render_radicale
  chmod 644 "$INSTALL_DIR/compose.yaml" "$INSTALL_DIR/versions.lock" "$INSTALL_DIR/.env" "$INSTALL_DIR/state.env" "$INSTALL_DIR/caddy/Caddyfile" "$INSTALL_DIR/hearthold/extra.json" "$INSTALL_DIR/lib/"*
  chmod 755 "$INSTALL_DIR" "$INSTALL_DIR/caddy" "$INSTALL_DIR/home" "$INSTALL_DIR/lib" "$INSTALL_DIR/hearthold" "$INSTALL_DIR/hearthold/config"
  say 'in %s' "$INSTALL_DIR"
}

# Tests only (box/test/e2e-domain.sh): certificates from a test server instead of Let's Encrypt.
test_authority() { [ -z "${BOX_ACME_CA:-}" ] || printf '{\n\tacme_ca %s\n\tacme_ca_root /data/acme-root.pem\n}\n' "$BOX_ACME_CA"; }

# Without a domain, all the applications share one address: a browser sends the cookies of each to every port. Caddy keeps
# those that open a session for the application that made them, so that one taken over does not receive the keys of the others.
SESSIONS="paperless sessionid csrftoken
hearthold __Secure-hearthold_home
immich immich_[a-z_]+
wallos PHPSESSID wallos_login
adguard agh_session"
foreign_cookies() { # NAME: the cookies of the other applications, as a regular expression
  awk -v me="$1" '$1 != me { for (i = 2; i <= NF; i++) out = out (out == "" ? "" : "|") $i } END { print out }' <<< "$SESSIONS"
}

# One Caddy site per application installed.
app_sites() {
  local name port sub upstream
  while read -r name port sub upstream; do
    enabled "$name" || continue
    if [ -n "$DOMAIN" ]; then printf '%s.%s {\n' "$sub" "$DOMAIN"; else printf '%s {\n' "$(sites "$port")"; fi
    if [ "$name" = adguard ]; then printf '\timport local_only\n'   # the DNS of the home is never managed from outside
    else local_only_import; [ "$PUBLIC" = 1 ] || printf '\n'; fi
    [ -z "$DOMAIN" ] && printf '\ttls internal\n'
    [ "$name" = vaultwarden ] && printf '\t@admin path /admin /admin/*\n\trespond @admin 404\n'
    [ -n "$DOMAIN" ] || printf '\trequest_header Cookie "(^|;\\s*)(%s)=[^;]*" ""\n\trequest_header Cookie "^;\\s*" ""\n' "$(foreign_cookies "$name")"
    printf '\treverse_proxy %s\n}\n' "$upstream"
  done <<< "$APP_TABLE"
}

# Blocks of the Hearthold configuration that only the box knows (merged by « hearthold init --extra », and added to an
# existing configuration when an application is installed later). No secret: those come from files.
# Links of the household's screen on phones (box devices), named in the language of the box.
home_links() {
  local a fr en url sep=""
  while read -r a fr en url; do
    [ "$a" = paperless ] || enabled "$a" || continue
    printf '%s{ "name": "%s", "url": "%s" }' "$sep" "$([ "$BOX_LANG" = fr ] && echo "$fr" || echo "$en")" "$url"; sep=", "
  done <<< "paperless Papiers Papers $URL_PAPERLESS
actual Budget Budget $URL_ACTUAL
wallos Abonnements Subscriptions $URL_WALLOS
immich Photos Photos $URL_IMMICH
vaultwarden Coffre Vault $URL_VAULTWARDEN"
}
render_extra() {
  printf '{\n  "paperless": { "public_url": "%s" }' "$URL_PAPERLESS"
  enabled radicale && printf ',\n  "caldav": { "url": "http://radicale:5232/%s/", "username": "hearthold", "calendars": [], "timezone": "%s", "write": false, "public_url": "%s" }' "$CAL_USER" "$TZ_NAME" "$URL_RADICALE"
  enabled actual && printf ',\n  "actual": { "files": "/actual/user-files", "budget": null, "currency": "%s", "public_url": "%s" }' "$([ "$BOX_LANG" = fr ] && echo EUR || echo USD)" "$URL_ACTUAL"
  enabled wallos && printf ',\n  "wallos": { "db": "/wallos/wallos.db", "public_url": "%s" }' "$URL_WALLOS"
  # Only once the wiring got a key: Hearthold does not start with an Immich block and no key.
  if enabled immich && { [ "$DRY" = 1 ] || [ -s "$INSTALL_DIR/secrets/immich_api_key" ]; }; then printf ',\n  "immich": { "url": "http://immich:2283", "public_url": "%s" }' "$URL_IMMICH"; fi
  printf ',\n  "pdf": { "url": "http://paperless-gotenberg:3000" }'
  printf ',\n  "home": { "enabled": true, "state_dir": "/data/home", "public_url": "%s", "links": [%s], "notifications": true, "timezone": "%s" }' "${URL_HEARTHOLD%/mcp}" "$(home_links)" "$TZ_NAME"
  printf '\n}\n'
}

# Radicale: the household account (read and write, for the phones) and « hearthold » (read only, everything).
render_radicale() {
  cat > "$INSTALL_DIR/radicale/config" <<EOF
# Written by install.sh.
[server]
hosts = 0.0.0.0:5232
[auth]
type = htpasswd
htpasswd_filename = /config/users
# The passwords are long random secrets kept in secrets/ anyway: a hash would add nothing here.
htpasswd_encryption = plain
[rights]
type = from_file
file = /config/rights
[storage]
filesystem_folder = /data/collections
EOF
  cat > "$INSTALL_DIR/radicale/rights" <<'EOF'
# Written by install.sh. First matching section wins.
[hearthold]
user: hearthold
collection: .*
permissions: Rr
[root]
user: .+
collection:
permissions: R
[principal]
user: .+
collection: {user}
permissions: RW
[calendars]
user: .+
collection: {user}/[^/]+
permissions: rw
EOF
  # Passwords: for Radicale alone, and created that way (umask gives way to rights inherited from the folder, default ACL).
  install -m 600 /dev/null "$INSTALL_DIR/radicale/users"
  { printf '%s:%s\n' "$CAL_USER" "$(cat "$INSTALL_DIR/secrets/radicale_family_password")"
    printf 'hearthold:%s\n' "$(cat "$INSTALL_DIR/secrets/radicale_hearthold_password")"; } > "$INSTALL_DIR/radicale/users"
  chmod 644 "$INSTALL_DIR/radicale/config" "$INSTALL_DIR/radicale/rights"
  [ "$DRY" = 1 ] || chown "$RADICALE_UID:$RADICALE_UID" "$INSTALL_DIR/radicale/users"
  chmod 755 "$INSTALL_DIR/radicale"
}

# Local network only, unless --public: anything from outside the private ranges is cut before reaching an application.
local_only_snippet() {
  [ "$PUBLIC" = 1 ] && ! enabled adguard && return 0
  printf '(local_only) {\n\t@outside not remote_ip private_ranges\n\tabort @outside\n}\n'
}
local_only_import() { [ "$PUBLIC" = 1 ] || printf '\timport local_only'; }  # its own line in the template

card() { printf '<a class="app" href="%s"><b>%s</b><small>%s</small></a>' "$1" "$2" "$3"; }    # ADDRESS TITLE TEXT
render_home() {
  local cert="" state="" first_steps
  # Filled in from status.json, written every 15 minutes by lib/alerts.sh; not on a box open to the Internet.
  [ "$PUBLIC" = 1 ] || state=$(
    printf '<div id="state" role="status" hidden'
    printf ' data-%s="%s"' ok "$(t 'All is well')" bad "$(t 'Something needs your attention')" now "$(t 'checked just now')" \
      min "$(t 'checked # min ago')" hours "$(t 'The box has not checked itself for # hours')" days "$(t 'The box has not checked itself for # days')"
    printf '></div>\n'
    cat <<'EOF'
<script>
fetch('status.json', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).then((s) => {
  if (!s) return;
  const box = document.getElementById('state'), say = (key, n) => box.dataset[key].replace('#', n), minutes = Math.max(0, Math.round((Date.now() / 1000 - s.checked) / 60));
  const old = minutes > 60, bad = old || s.problems.length > 0, title = document.createElement('b');
  title.textContent = old ? (minutes < 2880 ? say('hours', Math.round(minutes / 60)) : say('days', Math.round(minutes / 1440))) : say(bad ? 'bad' : 'ok');
  box.append(title);
  if (!old) box.append(' (' + (minutes < 1 ? say('now') : say('min', minutes)) + ')');
  if (s.problems.length) {
    const list = document.createElement('ul');
    for (const p of s.problems) { const li = document.createElement('li'); li.textContent = p; list.append(li); }
    box.append(list);
  }
  box.className = bad ? 'bad' : '';
  box.hidden = false;
}).catch(() => {});
</script>
EOF
)
  [ -z "$DOMAIN" ] && cert=$(cat <<EOF
<li><details id="cert"><summary>$(t 'Install the certificate of the box (once per device)')</summary>
<p>$(t 'Without it, browsers warn at each visit, and the phone applications refuse the box.')</p>
<p><a class="get" id="crt" href="hearthold-box-root.crt" download>$(t 'Download the certificate')</a><br><small>$(t 'In the lists, it is called « Caddy Local Authority ».')</small></p>
<p>$(t 'Then, on this device:')</p>
<div id="devices">
<details data-device="windows"><summary>Windows</summary><ol>
<li>$(t 'Open the downloaded file, then « Open » if Windows asks.')</li>
<li>$(t '« Install certificate… », « Current user », « Next ».')</li>
<li>$(t '<b>Do not keep the automatic choice</b>: « Place all certificates in the following store », « Browse… », « Trusted Root Certification Authorities », « OK ».')</li>
<li>$(t '« Next », « Finish », then « Yes » to the security warning.')</li>
</ol></details>
<details data-device="android"><summary>Android</summary><ol>
<li>$(t 'Open the settings of the phone, and search for « CA certificate » in them.')</li>
<li>$(t 'Choose « CA certificate » (not « Wi-Fi », nor « VPN and app »), « Install anyway », then the downloaded file.')</li>
</ol><p><small>$(t 'Not found? Security and privacy → More security settings → Encryption &amp; credentials → Install a certificate. The names change with the brand.') $(t 'Android then says that the network may be monitored: it says so for any certificate added by hand.')</small></p></details>
<details data-device="ios"><summary>iPhone, iPad</summary><ol>
<li>$(t 'Do this in Safari: press the button above, then « Allow ».')</li>
<li>$(t 'Settings → « Profile Downloaded », at the top → « Install ».')</li>
<li>$(t '<b>One step is left, often forgotten</b>: Settings → General → About → Certificate Trust Settings, at the bottom → turn it on.')</li>
</ol></details>
<details data-device="mac"><summary>Mac</summary><ol>
<li>$(t 'Open the downloaded file: Keychain Access opens. Add it to « login ».')</li>
<li>$(t 'Search for « Caddy » there, and double-click the certificate.')</li>
<li>$(t 'Open « Trust », choose « Always Trust », close the window, and give your password.')</li>
</ol></details>
<details data-device="linux"><summary>Linux</summary><ul>
<li>$(t 'Firefox: Settings → search for « certificates » → « View Certificates… » → « Authorities » → « Import… » → the file → tick « Trust this CA to identify websites ».')</li>
<li>$(t 'Chrome and others: Settings → search for « certificates » → import the file among the authorities.')</li>
</ul></details>
</div>
<p>$(t 'Close the browser completely, then open this page again: the warning is gone. It is the same for Firefox, which uses the certificates of Windows, macOS and Android.')</p>
</details></li>
<script>
/* The device that reads this page comes first. Decided here, in the browser: nothing is sent. */
{ const ua = navigator.userAgent, touch = navigator.maxTouchPoints > 1;
  const name = /Android/.test(ua) ? 'android' : /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && touch) ? 'ios' : /Windows/.test(ua) ? 'windows' : /Macintosh/.test(ua) ? 'mac' : /Linux|X11/.test(ua) ? 'linux' : '';
  const mine = name && document.querySelector('[data-device=' + name + ']');
  if (mine) { mine.open = true; mine.parentNode.prepend(mine); }
  /* Safari offers to install a certificate that it opens, not one it was told to save. */
  if (name === 'ios') document.getElementById('crt').removeAttribute('download'); }
</script>
EOF
)
  local keep=""; [ -n "$LOCAL_NAME" ] || keep="<li>$(t 'Keep this address: in the settings of your router, reserve %s for the box (« static lease » or « DHCP reservation »). Otherwise, one day, nothing answers any more.' "<code>$BOX_IP</code>")</li>"
  local phone; phone=$(t 'Connect your phone: %s shows a code to scan with it. It then shows the week, and the deadlines of the next 30 days.' '<code>box devices add</code>')
  [ -n "$DOMAIN" ] || phone="$(t 'On your phone, on the home Wi-Fi, open this same page (%s shows a code to scan) and install the certificate there too.' '<code>box pair</code>') $phone"
  phone="<li>$phone</li>"
  # What to do the first time, in order. Folded once « Done » was pressed on that device.
  first_steps=$(cat <<EOF
<details id="first" open>
<summary><b>$(t 'To begin')</b></summary>
<ol>
$cert
<li>$(t 'Get the passwords: on the machine of the box, type %s. They open on a page, with buttons to copy them.' '<code>sudo box secrets share</code>')</li>
<li>$(t 'Add a first paper: open « Papers » below (user « admin »), and drop a PDF or a photo on the page. A minute later, open it: choose its type, and fill in « Deadline » if it has one.')</li>
$phone
$keep
<li>$(t 'Plug in another disk, then: %s. Until then, nothing is backed up.' '<code>sudo box backup setup</code>')</li>
</ol>
<p><small>$(t 'The commands are typed on the machine of the box, on its own screen or from your computer with %s.' "<code>ssh $(t 'your-name')@$BOX_IP</code>")</small></p>
<button type="button" id="done" hidden>$(t 'Done, fold this')</button>
</details>
<script>
{ const first = document.getElementById('first'), done = document.getElementById('done');
  try { if (localStorage.getItem('begun')) first.open = false; done.hidden = false; } catch { /* no storage: always open */ }
  done.onclick = () => { localStorage.setItem('begun', '1'); first.open = false; }; }
</script>
EOF
)
  cat > "$INSTALL_DIR/home/index.html" <<EOF
<!DOCTYPE html>
<html lang="$BOX_LANG">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Hearthold box</title>
<style>body{font-family:system-ui,sans-serif;max-width:42rem;margin:2rem auto;padding:0 1rem;line-height:1.5;color:#1d2b2a}
a.app{display:block;padding:1rem;margin:.5rem 0;border:1px solid #cdd8d6;border-radius:.6rem;text-decoration:none;color:inherit}
a.app b{display:block;font-size:1.1rem}small{color:#5b6b69}
#state{padding:.6rem 1rem;border-radius:.6rem;background:#e6f2ec}#state.bad{background:#fdecd8}#first{padding:.8rem 1rem;margin:1rem 0;border-radius:.6rem;background:#f3f1e7}summary{cursor:pointer}#first li{margin:.5rem 0}code{background:#0001;padding:.1rem .3rem;border-radius:.3rem;overflow-wrap:anywhere}button{font:inherit;padding:.4rem .9rem}#state ul{margin:.3rem 0;padding-left:1.2rem}#devices details{margin:.4rem 0;padding:.5rem .8rem;border:1px solid #cdd8d6;border-radius:.5rem;background:#fff}a.get{display:inline-block;margin:.4rem 0;padding:.6rem 1.1rem;border-radius:.5rem;background:#1f5f4a;color:#fff;font-weight:600;text-decoration:none}</style></head>
<body>
<h1>Hearthold box</h1>
$state
$first_steps
<h2>$(t 'Applications')</h2>
$(card "$URL_PAPERLESS" "$(t 'Papers')" "$(t 'Paperless. Household papers: scan, search, deadlines. User « admin », password: sudo box secrets show paperless')")
$(enabled radicale && card "$URL_RADICALE" "$(t 'Calendars')" "$(t 'On phones: DAVx5 (Android) or Settings → Calendar → Accounts (iPhone), address %s, user « %s », password: sudo box secrets show agenda' "$URL_RADICALE" "$CAL_USER")")
$(enabled actual && card "$URL_ACTUAL" "$(t 'Budget')" "$(t 'Actual. Server password: sudo box secrets show budget')")
$(enabled wallos && card "$URL_WALLOS" "$(t 'Subscriptions')" "$(t 'Wallos. User and password: sudo box secrets show subscriptions')")
$(enabled vaultwarden && card "$URL_VAULTWARDEN" "$(t 'Passwords')" "$(t 'Vaultwarden. On phones: the Bitwarden app, « self-hosted », with this address. To open an account: sudo box invite ADDRESS')")
$(enabled adguard && card "$URL_ADGUARD" "$(t 'Ad blocking')" "$(t 'AdGuard Home. User and password: sudo box secrets show dns')")
$(enabled immich && card "$URL_IMMICH" "Photos" "$(t 'Immich. On phones: the Immich app, with this address. E-mail and password: sudo box secrets show photos')")
$(card "guest-sheet.html?lang=$BOX_LANG" "$(t 'Sheet for a babysitter or a guest')" "$(t 'Fill in, print. What you type stays on your device')")
$(card "${URL_HEARTHOLD%/mcp}/home/" "$(t 'The week, on your phone')" "$(t 'Appointments and deadlines. To connect a phone: box devices add')")
$([ -s "$INSTALL_DIR/home/hearthold.mcpb" ] && printf '<a class="app" href="hearthold.mcpb" download><b>Claude Desktop</b><small>%s</small></a>' "$(t 'Windows and macOS: download, double-click, then paste the token: sudo box secrets share hearthold. If the address of the box changes, download it again here')")
$(card "https://github.com/hearthold-app/hearthold#readme" "Hearthold" "$(t 'For your AI assistant (MCP): %s' "$URL_HEARTHOLD")")
<p><small>$(t 'Backups: sudo box backup setup, then box status shows the last one.')</small></p>
</body></html>
EOF
  cp "$HERE/lib/guest-sheet.html" "$INSTALL_DIR/home/guest-sheet.html"
  chmod 644 "$INSTALL_DIR/home/index.html" "$INSTALL_DIR/home/guest-sheet.html"
}

# The extension for Claude Desktop, on the home page: address and public certificate of this box, never the token.
claude_desktop() {
  local out="$INSTALL_DIR/home/hearthold.mcpb" crt="$INSTALL_DIR/home/hearthold-box-root.crt"
  [ -z "$DOMAIN" ] || crt=/dev/null
  if [ -r "$crt" ] && compose run --rm --no-deps -T -e BOX_MESSAGES="$MSG_LANG" -e BOX_HEARTHOLD_URL="$URL_HEARTHOLD" -e BOX_LANG="$BOX_LANG" hearthold box-wire claude-desktop < "$crt" > "$out.new" && [ -s "$out.new" ]; then
    chmod 644 "$out.new"; mv -- "$out.new" "$out"
  else
    rm -f -- "$out.new" "$out"; warn 'the extension for Claude Desktop could not be prepared: docs/clients.md tells how to do without it'
  fi
  render_home
}

# ---------------------------------------------------------------- 5. start and wire
start() {
  step 'Starting'
  say 'The first time, %s GB are downloaded: about 10 minutes with fibre, up to an hour with a slow line. Nothing moves on the screen meanwhile.' "$(enabled immich && echo 3.5 || echo 2.3)"
  # Closed to the other accounts of the machine when created, whatever the folder above hands down. One opened since on
  # purpose (a scanner that drops its files in paperless/consume) stays as it is.
  local d
  mkdir -p "$DATA_DIR"
  for d in paperless caddy hearthold radicale actual wallos vaultwarden adguard tailscale immich; do
    [ -d "$DATA_DIR/$d" ] || mkdir -m 700 "$DATA_DIR/$d"
  done
  mkdir -p "$DATA_DIR"/paperless/{db,redis,data,media,consume,export} "$DATA_DIR/caddy" "$DATA_DIR/hearthold" \
    "$DATA_DIR/radicale" "$DATA_DIR/actual" "$DATA_DIR/wallos/db" "$DATA_DIR/wallos/logos" "$DATA_DIR/vaultwarden" "$DATA_DIR"/adguard/{conf,work} "$DATA_DIR/tailscale" "$DATA_DIR"/immich/{library,db,models,cache}
  chown "$RADICALE_UID:$RADICALE_UID" "$DATA_DIR/radicale"
  chmod 755 "$DATA_DIR/immich/db"   # its Postgres leaves root, then goes through here to its own private folder (db/19)
  chown -R "$HEARTHOLD_UID:$HEARTHOLD_UID" "$DATA_DIR/actual"
  [ -e "$DATA_DIR/$MARKER" ] || printf 'Data of the Hearthold box. « box uninstall --purge » deletes the folders of its applications here.\n' > "$DATA_DIR/$MARKER"
  chmod 755 "$DATA_DIR"
  owned_by_hearthold "$DATA_DIR/hearthold"
  pull_images
  close_box
  compose up -d --wait paperless
  say 'paperless: up'
}

# A registry that limits its traffic, or a short network cut, stops « compose pull » at once: try again, what is already
# downloaded is kept. An image already there (a local test build) is not pulled again.
pull_images() {
  local wait
  for wait in 10 20 40; do
    compose pull -q --policy missing && return 0
    say 'download interrupted, trying again in %s seconds' "$wait"; sleep "$wait"
  done
  compose pull -q --policy missing || die 'the images could not be downloaded: see the message above, then run the same command again'
}

# On a box already running: « compose up » does not restart a container when only the content of its files changed, so
# Caddy would go on with the old addresses and access rules (after --local, still open to all). What reads the rendered
# files is stopped here and started again at the end of « wire »: if something fails in between, the box stays closed.
close_box() {
  local a
  CLOSED=1; PENDING=0
  compose stop caddy hearthold
  if enabled radicale; then compose stop radicale; fi
  if ! enabled adguard && [ -n "$(compose --profile adguard ps -aq adguard 2>/dev/null)" ]; then
    warn 'AdGuard is taken out: if your router gives %s as DNS, put its former DNS back, or the home has no Internet' "$BOX_IP"
  fi
  for a in $OPTIONAL_APPS; do  # taken out by --apps: no container left running; the data stays
    # shellcheck disable=SC2046  # several services for one application
    enabled "$a" || compose --profile "$a" rm --stop --force $(services_of "$a")
  done
}

wire() {
  step 'Wiring Hearthold'
  # Read-only account « chat-ro » and its token: written straight into the secret file, never shown.
  local tmp="$INSTALL_DIR/secrets/.wire.tmp" admin_token="$INSTALL_DIR/secrets/.paperless_admin_token"
  local errlog="$INSTALL_DIR/wire-paperless.log"
  # « docker exec » skips the image's entrypoint, which turns the *_FILE variables into values: do it here, in the container,
  # as root (the secret files are root's, mode 600), then run Django as the « paperless » user so no file becomes root's.
  local PAPERLESS_SHELL; PAPERLESS_SHELL=$(cat "$INSTALL_DIR/lib/paperless-shell.sh")
  # Two marked lines come back: the read-only token (kept) and an administrator token (used just below, then deleted).
  install -m 600 /dev/null "$errlog"
  compose exec -T paperless bash -c "$PAPERLESS_SHELL" < "$INSTALL_DIR/lib/paperless-chat-ro.py" > "$tmp" 2> "$errlog" || true
  sed -n 's/^HEARTHOLD_BOX_ADMIN_TOKEN //p' "$tmp" > "$admin_token"
  sed -n 's/^HEARTHOLD_BOX_TOKEN //p' "$tmp" > "$tmp.ro"
  local admin_token_new=0; grep -qx 'HEARTHOLD_BOX_ADMIN_TOKEN_NEW 1' "$tmp" && admin_token_new=1
  rm -f "$tmp"
  if [ ! -s "$tmp.ro" ] || [ ! -s "$admin_token" ]; then rm -f "$tmp.ro" "$admin_token"; tail -20 "$errlog" >&2; die 'could not create the read-only Paperless account'; fi
  rm -f "$errlog"
  mv "$tmp.ro" "$INSTALL_DIR/secrets/paperless_chat_ro"; chmod 600 "$INSTALL_DIR/secrets/paperless_chat_ro"
  owned_by_hearthold "$INSTALL_DIR/secrets/paperless_chat_ro"
  say 'paperless: administrator « admin » and read-only account « chat-ro »'

  # Starter document types and deadline fields, then the Hearthold configuration from what Paperless now says.
  compose run --rm --no-deps -T -e BOX_MESSAGES="$MSG_LANG" --user 0:0 -e BOX_LANG="$BOX_LANG" -e BOX_PAPERLESS_ADMIN_TOKEN_FILE=/run/box/admin_token \
    -v "$admin_token:/run/box/admin_token:ro" hearthold box-wire paperless || { rm -f "$admin_token"; die 'could not prepare Paperless'; }
  rm -f "$admin_token"
  if [ "$admin_token_new" = 1 ]; then  # an administrator token made for the wiring only: it does not stay valid in Paperless
    printf 'from rest_framework.authtoken.models import Token\nToken.objects.filter(user__username="admin").delete()\n' \
      | compose exec -T paperless bash -c "$PAPERLESS_SHELL" >/dev/null 2>&1 || warn 'could not delete the temporary Paperless administrator token'
  fi
  wire_others
  render_extra > "$INSTALL_DIR/hearthold/extra.json"   # again: the Immich key is known now
  # As root in the container, without any capability: hearthold/ is root's. Root cannot read there a secret kept for the
  # Hearthold user, hence the copy for « init ».
  if [ -s "$INSTALL_DIR/hearthold/config/hearthold.json" ]; then
    # Kept as it is; only the blocks of applications installed since are added, and the addresses of the box follow it.
    compose run --rm --no-deps -T -e BOX_MESSAGES="$MSG_LANG" --user 0:0 -v "$INSTALL_DIR/hearthold:/out" -e BOX_CONFIG=/out/config/hearthold.json -e BOX_EXTRA=/out/extra.json \
      -e BOX_WRITTEN=/out/written.json hearthold box-wire config
    # Opened to the Internet now: adding papers from a phone stops, until « box devices add --deposit » is asked for again.
    if [ "$PUBLIC" = 1 ] && [ "$WAS_PUBLIC" != 1 ]; then
      compose run --rm --no-deps -T -e BOX_MESSAGES="$MSG_LANG" --user "$(stat -c %u:%g "$INSTALL_DIR/hearthold/config")" -v "$INSTALL_DIR/hearthold:/out" \
        -e BOX_CONFIG=/out/config/hearthold.json -e BOX_DEPOSIT=off hearthold box-wire deposit
    fi
  else
    local ro="$INSTALL_DIR/secrets/.chat_ro_for_init"
    cat "$INSTALL_DIR/secrets/paperless_chat_ro" > "$ro"
    compose run --rm --no-deps -T -e BOX_MESSAGES="$MSG_LANG" --user 0:0 -v "$INSTALL_DIR/hearthold:/out" -v "$ro:/run/box/token:ro" -e HEARTHOLD_PAPERLESS_TOKEN_FILE=/run/box/token hearthold \
      init --yes --paperless-url http://paperless:8000 --out /out --extra /out/extra.json --no-env || { rm -f "$ro"; die 'could not write the configuration of Hearthold'; }
    rm -f "$ro"
  fi
  root_only
  compose up -d --wait
  CLOSED=0
  # The certificate of the box's authority, offered on the home page (it is public).
  if [ -z "$DOMAIN" ]; then
    local crt="$DATA_DIR/caddy/caddy/pki/authorities/local/root.crt"
    for _ in $(seq 1 30); do [ -s "$crt" ] && break; sleep 1; done
    if [ -s "$crt" ]; then install -m 644 "$crt" "$INSTALL_DIR/home/hearthold-box-root.crt"; else warn "Caddy's root certificate not found yet: re-run install.sh"; fi
  fi
  claude_desktop
  compose run --rm --no-deps -T -e BOX_MESSAGES="$MSG_LANG" hearthold check --config /config/hearthold.json \
    | sed -nE '1{s/ — .*//;p};/^(privacy|confidentialité)/p;/WARNING|ATTENTION/p;/^Budget/p'
}

# Calendars, budget and subscriptions: started, then prepared, secrets read from files.
wire_others() {
  local apps=() services=() a
  # shellcheck disable=SC2207  # words without spaces
  for a in $OPTIONAL_APPS; do enabled "$a" && apps+=("$a") && services+=($(services_of "$a")); done
  [ ${#apps[@]} = 0 ] && return 0
  compose up -d --wait "${services[@]}"
  if enabled radicale; then
    compose run --rm --no-deps -T -e BOX_MESSAGES="$MSG_LANG" --user 0:0 -e BOX_LANG="$BOX_LANG" -e BOX_RADICALE_USER="$CAL_USER" -e BOX_RADICALE_PASSWORD_FILE=/run/box/pw \
      -v "$INSTALL_DIR/secrets/radicale_family_password:/run/box/pw:ro" hearthold box-wire radicale
  fi
  if enabled actual; then
    compose run --rm --no-deps -T -e BOX_MESSAGES="$MSG_LANG" --user 0:0 -e BOX_ACTUAL_PASSWORD_FILE=/run/box/pw \
      -v "$INSTALL_DIR/secrets/actual_password:/run/box/pw:ro" hearthold box-wire actual
  fi
  if enabled wallos; then wire_wallos; fi
  if enabled immich; then wire_immich; fi
  if enabled adguard; then
    compose run --rm --no-deps -T -e BOX_MESSAGES="$MSG_LANG" --user 0:0 -e BOX_ADGUARD_USER="$CAL_USER" -e BOX_ADGUARD_PASSWORD_FILE=/run/box/pw \
      -v "$INSTALL_DIR/secrets/adguard_password:/run/box/pw:ro" hearthold box-wire adguard
  fi
  say 'applications: %s' "${apps[*]}"
}

# Household account of Wallos. An account already there is never touched; when the box did not make it, no password is
# kept: « sudo box secrets show subscriptions » would show one that does not work.
wire_wallos() {
  local pw="$INSTALL_DIR/secrets/wallos_password" fresh=0 answer
  [ -s "$pw" ] || fresh=1
  gen_secret wallos_password 18
  answer=$(compose exec -T -u www-data -w /var/www/html wallos php -r "$(sed 1d "$INSTALL_DIR/lib/wallos-account.php")" -- \
    "$CAL_USER" "$BOX_LANG" "$([ "$BOX_LANG" = fr ] && echo EUR || echo USD)" < "$pw") \
    || { [ "$fresh" = 0 ] || rm -f "$pw"; die 'could not create the Wallos account'; }
  case "${answer##*$'\n'}" in  # last line: PHP may print a notice before it
    created) say 'wallos: household account « %s »' "$CAL_USER" ;;
    exists) [ "$fresh" = 0 ] || rm -f "$pw"; say 'wallos: account already there, kept' ;;
    *) [ "$fresh" = 0 ] || rm -f "$pw"; die 'unexpected answer from Wallos while creating the account: %s' "$answer" ;;
  esac
}

summary() {
  local card mac=""
  install -m 755 "$INSTALL_DIR/box" /usr/local/bin/box
  card=$( { ip -4 -o addr show 2>/dev/null || true; } | awk -v ip="$BOX_IP" '{a=$4; sub(/\/.*/, "", a); if (a == ip) {print $2; exit}}')
  [ -z "$card" ] || mac=$(cat "/sys/class/net/$card/address" 2>/dev/null) || true
  say '\nThe box is ready.\n'
  say '1. Open the home page, from a phone or a computer on the home network:   %s' "$URL_HOME"
  [ -n "$DOMAIN" ] || say '   The browser says that the connection is not private: expected the first time, the certificate is made by your box.\n   Choose « Advanced », then continue: that page explains how to install the certificate, once per device.'
  say '\n2. See the passwords there, without copying them by hand:   sudo box secrets share'
  if [ -n "$LOCAL_NAME" ]; then say '\n3. That address stays right even if your router moves the box. A device that does not find it can use:   https://%s' "$BOX_IP"
  else say '\n3. Keep this address: in the settings of your router, reserve %s for this machine\n   (« static lease » or « DHCP reservation »; its name in the list: %s).' "$BOX_IP" "$(hostname 2>/dev/null || echo '?')${mac:+ / $mac}"; fi
  [ -s "$INSTALL_DIR/backup.env" ] || say '\n4. Nothing is backed up yet. Plug in another disk, then:   sudo box backup setup'
  say '\nPhones: box pair      State: box status      Applications: box apps      Everything else: box help'
  if enabled vaultwarden; then say 'Passwords of the family (Vaultwarden): one account per person, sudo box invite you@example.org'; fi
  if enabled adguard; then say 'Ad blocking: nothing changes at home until your router gives %s as DNS server' "$BOX_IP"; fi
  if enabled tailscale; then say 'From outside: sudo box remote'; fi
}

# Immich: the household account (its first account is the administrator) and, for Hearthold, a key that can only read.
wire_immich() {
  local key="$INSTALL_DIR/secrets/immich_api_key" answer have=0
  [ -s "$key" ] && have=1
  answer=$(compose run --rm --no-deps -T -e BOX_MESSAGES="$MSG_LANG" --user 0:0 -e BOX_IMMICH_USER="$CAL_USER" -e BOX_IMMICH_HAVE_KEY="$have" -e BOX_IMMICH_PASSWORD_FILE=/run/box/pw \
    -v "$INSTALL_DIR/secrets/immich_password:/run/box/pw:ro" hearthold box-wire immich) || die 'could not prepare Immich'
  if [ -n "$answer" ]; then printf '%s\n' "$answer" | sed -n 's/^HEARTHOLD_BOX_IMMICH_KEY //p' | tr -d '\n' > "$key"; fi
  chmod 600 "$key"; owned_by_hearthold "$key"
}

# Not « box up »: it would open applications whose account is perhaps not created yet.
CLOSED=0; PENDING=0
closed_notice() {
  local rc=$?
  [ "$PENDING" = 0 ] || t '\nThe new settings are NOT applied: a box already running goes on with the old ones, access included.\nFix the error above, then run the same command again.\n' >&2
  [ "$CLOSED" = 0 ] || t '\nThe installation did not finish: the box is closed (nothing answers), its data is intact.\nFix the error above, then run the same command again: it opens the box when everything is ready.\n' >&2
  # A command that failed with a code of its own: 1 for whoever called, so that get.sh shows the report. Not after Ctrl+C.
  case "$rc" in 0|1|2|129|130|141|143) ;; *) t '\nThe installation stopped on an error it does not know: see the message above, then run the same command again.\n' >&2; exit 1 ;; esac
}

# NAME.local, announced on the home network (mDNS): Windows, macOS, iPhone, Linux and recent Android find it by themselves.
# The name follows the machine when the router gives it another address.
announce() {
  local conf=/etc/avahi/avahi-daemon.conf kept="$INSTALL_DIR/avahi-daemon.conf.before"
  if [ -z "$LOCAL_NAME" ]; then
    [ ! -f "$kept" ] || { cp -- "$kept" "$conf" && rm -f -- "$kept"; systemctl try-restart avahi-daemon || true; }
    return 0
  fi
  step 'Announcing %s.local on the home network' "$LOCAL_NAME"
  command -v avahi-daemon >/dev/null || { apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq --no-install-recommends avahi-daemon >/dev/null; } || die 'avahi-daemon could not be installed'
  local first=0
  [ -f "$kept" ] || { first=1; mkdir -p "$INSTALL_DIR"; cp -- "$conf" "$kept"; }
  local before; before=$(cat -- "$conf")
  # The box answers in IPv4 only: no IPv6 address under its name.
  sed -E '/^#?(host-name|publish-aaaa-on-ipv4|use-ipv6)=/d' "$kept" | sed -e "/^\[server\]/a host-name=$LOCAL_NAME\nuse-ipv6=no" -e '/^\[publish\]/a publish-aaaa-on-ipv4=no' > "$conf"
  { systemctl enable -q avahi-daemon && systemctl restart avahi-daemon; } || true   # not started: no state below
  # When another device has that name already, avahi takes hearthold-2, which nobody expects.
  # State 2: registered. Before it, avahi still gives the name it was asked for, taken or not.
  local got="" state=""
  for _ in $(seq 1 15); do
    state=$(busctl --system call org.freedesktop.Avahi / org.freedesktop.Avahi.Server GetState 2>/dev/null) || state=""
    [ "$state" != "i 2" ] || break
    sleep 1
  done
  got=$(busctl --system call org.freedesktop.Avahi / org.freedesktop.Avahi.Server GetHostName 2>/dev/null | cut -d'"' -f2) || got=""
  if [ "$state" != "i 2" ] || [ "$got" != "$LOCAL_NAME" ]; then
    # A box that has this name already goes on: an update is not undone for it, and the address in figures still works.
    if [ "$state" != "i 2" ]; then warn '%s.local could not be announced on the home network: systemctl status avahi-daemon' "$LOCAL_NAME"
    else warn 'another device of the home already answers to %s.local: choose another name' "$LOCAL_NAME"; fi
    ! grep -qxF "host-name=$LOCAL_NAME" <<< "$before" || return 0
    printf '%s\n' "$before" > "$conf"; systemctl restart avahi-daemon || true
    # Nothing left in the folder of a new box: the next try would take it for somebody else's.
    [ "$first" = 0 ] || { rm -f -- "$kept"; rmdir -- "$INSTALL_DIR" 2>/dev/null || true; }
    die 'the box did not take the name %s.local' "$LOCAL_NAME"
  fi
  say '%s.local → %s' "$LOCAL_NAME" "$BOX_IP"
}

# The page is there before saying so. Over HTTP (it answers with the way to HTTPS): with a domain, the certificate may still be on its way.
answers() {
  local code=000
  for _ in $(seq 1 20); do
    code=$(curl -s -o /dev/null --max-time 5 -w '%{http_code}' "http://${BOX_BIND:-$BOX_IP}/") || code=000
    [ "$code" = 000 ] || return 0
    sleep 1
  done
  compose logs --tail 5 caddy >&2 || true
  die 'the home page of the box does not answer: see the message above'
}

main() {
  trap closed_notice EXIT
  trap 'exit 130' INT   # else Ctrl+C is lost when « docker compose » ends by itself on it, and the download starts again
  own_install_dir
  remember
  if [ "$DRY" = 1 ]; then
    settings; secrets; render
    say 'dry run: files written in %s, nothing started' "$INSTALL_DIR"
    return
  fi
  settings
  check_host
  announce   # before anything is written: a name that is refused leaves the box as it was, its next update included
  secrets
  render
  start
  wire
  answers
  if [ -s "$INSTALL_DIR/backup.env" ]; then BOX_DIR="$INSTALL_DIR" bash "$INSTALL_DIR/lib/backup.sh" timer; fi
  rm -f -- "$INSTALL_DIR/stopped"
  # The state of the box on its home page, and the alerts if they are on.
  if [ -d /run/systemd/system ]; then
    BOX_DIR="$INSTALL_DIR" bash "$INSTALL_DIR/lib/alerts.sh" timer || warn 'the box will not check itself: see above'
    # Not in the middle of « box update », which is a problem of its own until it ends: the timer comes after it.
    [ -s "$INSTALL_DIR/.update/phase" ] || BOX_DIR="$INSTALL_DIR" bash "$INSTALL_DIR/lib/alerts.sh" check >/dev/null || warn 'something does not work: sudo box check'
  fi
  summary
}

main
