#!/usr/bin/env bash
# box backup, box restore: encrypted copies of the box with restic, on another disk or in a remote storage.
#   backup.sh run | setup [OPTIONS] | list | restore [OPTIONS]       (called by « box », as root)
# The box keeps running during a backup: databases are exported first, files are copied next. A file added in between is
# harmless; a database line without its file would be a loss.
# Exit codes of « run », read by « box update »: 0 done, 3 no backup configured or a restoration not finished, 4 another command holds the box, 1 failed.
set -euo pipefail
umask 077   # not enough alone: rights inherited from a folder (default ACL) win over it, so what is private also gets its mode
BOX_DIR=${BOX_DIR:-/opt/hearthold-box}
CONF="$BOX_DIR/backup.env"            # BACKUP_REPO (and BACKUP_LOCAL=1 for a folder, BACKUP_MOUNT its disk); an address may hold a password (rest:https://user:…)
LAST="$BOX_DIR/backup.last"           # date of the last backup that worked, seconds
CHECKED="$BOX_DIR/backup.checked"     # same, for the weekly check
NOTED="$BOX_DIR/backup.noted"         # exists once somebody confirmed having the password outside the box; box status asks until then
WAITING="$BOX_DIR/backup.waiting"     # exists between « box restore » on a new box and its end: no backup of an empty or half restored box meanwhile
UNIT=/etc/systemd/system/hearthold-box-backup

# shellcheck source=box/lib/i18n.sh
. "${BASH_SOURCE[0]%/*}/i18n.sh"; load_lang "$(sed -n 's/^BOX_LANG=//p' "$BOX_DIR/state.env" 2>/dev/null || true)"
# shellcheck source=box/lib/disk.sh
. "${BASH_SOURCE[0]%/*}/disk.sh"
compose() { docker compose --project-directory "$BOX_DIR" -f "$BOX_DIR/compose.yaml" --env-file "$BOX_DIR/.env" "$@"; }
pin() { awk -v n="$1" '$1 == n {print $2}' "$BOX_DIR/versions.lock"; }
setting() { sed -n "s/^$1=//p" "$BOX_DIR/.env" | head -n 1; }
has() { case " $APPS " in *" $1 "*) return 0 ;; *) return 1 ;; esac; }

case "${1:-}" in -h|--help|help) ;; *) [ "$(id -u)" = 0 ] || die 'run it as root: sudo box backup' ;; esac
[ -f "$BOX_DIR/state.env" ] || die 'no box in %s' "$BOX_DIR"
# shellcheck disable=SC1091
. "$BOX_DIR/state.env"
DUMPS="$DATA_DIR/.backup"

take_lock() {
  if [ "${BOX_LOCK_HELD:-}" = 1 ]; then return 0; fi
  exec 9> /run/hearthold-box.lock
  if [ "${BOX_LOCK_WAIT:-}" = 1 ]; then flock -w 7200 9 || exit 4   # the timer waits for an installation to finish
  elif ! flock -n 9; then { t 'ERROR: '; say 'another command is working on the box (installation, backup or update)'; } >&2; exit 4; fi
  [ ! -s "$BOX_DIR/.update/phase" ] || die 'an update of the box was interrupted: run « sudo box update » first'
}

data_there() { [ -e "$DATA_DIR/.hearthold-box" ] || die 'the data of the box is not in %s: is its disk mounted?' "$DATA_DIR"; }

# ---------------------------------------------------------------- restic, in a container, on demand
MODE=ro   # the data folder is read-only for restic, except to restore
NEW=""    # « .new » while setup tries a password and keys not kept yet
NAMED=()  # one container at a time for what writes: a command cut half-way can leave its container running
restic() {
  local env="$BOX_DIR/secrets/backup_env" args=(run --rm "${NAMED[@]}" --hostname hearthold-box -e "RESTIC_PASSWORD_FILE=/box/secrets/backup_password$NEW" -e RESTIC_CACHE_DIR=/cache
    -v "$DATA_DIR:/data:$MODE" -v "$BOX_DIR:/box:ro" -v hearthold-box-backup-cache:/cache)
  if [ "${BACKUP_LOCAL:-}" = 1 ]; then args+=(-v "$BACKUP_REPO:/repo" -e RESTIC_REPOSITORY=/repo)
  else args+=(-e "RESTIC_REPOSITORY=$BACKUP_REPO"); fi
  case "$BACKUP_REPO" in sftp:*)
    set -- -o "sftp.args=-i /box/secrets/backup_ssh_key -o UserKnownHostsFile=/box/secrets/backup_ssh_hosts$NEW -o StrictHostKeyChecking=yes -o BatchMode=yes -o ConnectTimeout=20 -o ServerAliveInterval=30" "$@" ;;
  esac
  [ ! -s "$env$NEW" ] || env="$env$NEW"
  [ ! -s "$env" ] || args+=(--env-file "$env")
  [ ! -t 1 ] || args+=(-t)
  [ -z "$DRAWN" ] || args+=(-e RESTIC_PROGRESS_FPS=0.5)
  if [ -n "$LIMIT" ]; then docker "${args[@]}" --entrypoint timeout "$(pin RESTIC)" "$LIMIT" restic "$@"
  else docker "${args[@]}" "$(pin RESTIC)" "$@"; fi
}
# The same for what lasts: somebody at the keyboard reads our words, and restic's own go to the journal alone (at night, no terminal).
TOLD="" DRAWN=""   # DRAWN: its progress, drawn here on one line
tell() { # OPTIONS OF restic…; on failure, WHY holds what it said last
  local rc=0; TOLD=$(mktemp); [ ! -t 1 ] || DRAWN=1
  { restic "$@" 2>&1 >&3 3>&- | listen; } 3> >(progress) || rc=$?
  wait "$!" 2>/dev/null || true
  WHY=$(tail -n 20 "$TOLD"); rm -f -- "$TOLD"; TOLD="" DRAWN=""
  return "$rc"
}
listen() {
  local line waiting=0
  while IFS= read -r line; do
    printf '%s\n' "$line" >> "$TOLD"
    if [ ! -t 2 ]; then printf '%s\n' "$line" >&2
    elif [ "$waiting" = 0 ] && [[ $line == *'retrying after'* ]]; then waiting=1; say '\nThe storage does not answer any more: the box tries again, which can take more than half an hour. Ctrl+C stops it: the next backup starts again.' >&2; fi
  done
}
progress() { if [ -t 1 ]; then awk '/^\[[0-9:]+\]/ {sub(/, [0-9]+ errors.*/, ""); printf "\r%s\033[K", substr($0, 1, 78); bar = 1; fflush(); next} bar && /^\/(data|box)\// {next} {if (bar) print ""; bar = 0; print; fflush()} END {if (bar) print ""}'; else cat; fi; }
LIMIT=""   # seconds; without it, restic tries for a quarter of an hour, in silence, a storage that refuses its keys
# Is the storage open? Same codes as restic (0 yes, 10 nothing there yet, 12 wrong password); WHY holds what it said.
WHY=""
try_repo() {
  local rc=0
  if [ "${BACKUP_LOCAL:-}" != 1 ]; then LIMIT=60; [ "${BOX_LOCK_WAIT:-}" != 1 ] || LIMIT=900; fi   # at night, the connection may come back
  WHY=$(restic cat config --no-lock 2>&1 >/dev/null) || rc=$?
  LIMIT=""
  return "$rc"
}
why() { # what restic said, for somebody who does not know it; its own words when they are not known here
  case "$WHY" in
    *'signature we calculated'*|*InvalidAccessKeyId*|*SignatureDoesNotMatch*|*'Access Key'*|*AccessDenied*|*'Access Denied'*|*'no credentials'*|*AuthenticationFailed*|*' 401 '*|*' 403 '*|*'(401)'*|*'(403)'*)
      say 'The storage refuses these keys: look at the file given with --env-file.' ;;
    *'Permission denied ('*) say 'The storage refuses the key of the box: it is not among the authorized keys of this account.' ;;
    *'Host key verification failed'*|*'HOST IDENTIFICATION HAS CHANGED'*) say 'The machine at this address is not the one of the first time. If you replaced it: sudo box backup setup, with the same address.' ;;
    *[Pp]'ermission denied'*) say 'This account may not write in this folder: choose another one.' ;;
    *'no such host'*|*'not resolve'*|*'Name or service not known'*) say 'This address is not known: look at its spelling, and at the Internet connection.' ;;
    *'no space left'*|*'disk quota exceeded'*|*QuotaExceeded*) say 'There is no room left on this storage.' ;;
    *x509*|*certificate*) say 'The certificate of this storage is not a trusted one.' ;;
    *'no route to host'*|*'No route to host'*|*'connection refused'*|*'Connection refused'*|*'i/o timeout'*|*'timed out'*|*unreachable*|*'connection reset'*|*'Connection closed'*) say 'The storage does not answer: is it on, and connected?' ;;
    *) printf '%s\n' "$WHY" | tr -d '\r' | grep -v '^$' | grep -v 'context canceled\|signal terminated' | tail -n 3 || true ;;
  esac >&2
}

load_conf() {
  [ -s "$CONF" ] || return 1
  # shellcheck disable=SC1090
  . "$CONF"
}
# The repository must be the one made by « setup »: never made again here, or an unplugged disk would fill the system one.
open_repo() {
  mount_again
  if [ "${BACKUP_LOCAL:-}" = 1 ] && [ ! -f "$BACKUP_REPO/config" ]; then die 'no backup in %s: is the disk plugged in and mounted?' "$BACKUP_REPO"; fi
  local rc=0; try_repo || rc=$?
  case "$rc" in
    0) ;;
    10) die 'no backup in %s any more: was it deleted? To start again there: sudo box backup setup' "$BACKUP_REPO" ;;
    12) die 'the backup in %s was made with another password' "$BACKUP_REPO" ;;
    *) why; die 'the backup in %s cannot be opened' "$BACKUP_REPO" ;;
  esac
}
# For what writes, with the lock of the box held: nobody else uses this repository, so a lock found there was left by a
# command cut half-way (power, SSH) and would block every backup to come.
own_repo() {
  docker rm -f hearthold-box-restic >/dev/null 2>&1 || true
  NAMED=(--name hearthold-box-restic)
  open_repo
  restic unlock --remove-all >/dev/null || die 'the backup in %s stays locked' "$BACKUP_REPO"
}

# ---------------------------------------------------------------- setup
# Copied by hand on paper, and typed back one day: no 0/o, 1/l/i, groups of five. 25 of 31 characters: 123 bits.
new_password() {
  local p; p=$(LC_ALL=C tr -dc 'abcdefghjkmnpqrstuvwxyz23456789' < /dev/urandom 2>/dev/null | head -c 25 || true)
  [ "${#p}" = 25 ] || die 'could not make a password'
  printf '%s-%s-%s-%s-%s' "${p:0:5}" "${p:5:5}" "${p:10:5}" "${p:15:5}" "${p:20:5}"
}
as_written() { # the same, from what somebody typed: capitals, spaces, no dash
  local p; p=$(printf '%s' "$1" | tr '[:upper:]' '[:lower:]' | tr -dc 'a-z0-9')
  if [ "${#p}" = 25 ]; then printf '%s-%s-%s-%s-%s' "${p:0:5}" "${p:5:5}" "${p:10:5}" "${p:15:5}" "${p:20:5}"; else printf '%s' "$1"; fi
}
confirm_password() {
  local a="" pw="$BOX_DIR/secrets/backup_password"
  say 'Password of the backups: %s' "$(cat "$pw")"
  say 'WRITE IT DOWN OUTSIDE THE BOX (paper, phone): without it, nobody can read the backups, not even you.'
  if [ -e "$DATA_DIR/vaultwarden" ]; then say 'Not only in the passwords kept by the box: they would be lost with it.'; fi
  [ "$1" = ask ] && [ -t 0 ] || return 0
  while [ "$a" != "$(tail -c 4 "$pw")" ]; do
    read -r -p "$(t "Once it is written down, type its last 4 characters: ")" a || { echo; warn 'not confirmed. When it is written down: sudo box backup password'; return 0; }
  done
  : > "$NOTED"; chmod 644 "$NOTED"
}
password() { load_conf || die 'no backup configured: sudo box backup setup'; confirm_password ask; }

# A NAS or another machine by SFTP: a key made by the box, which can only be used by it, and the identity of that machine, kept
# from the first time. sftp:USER@MACHINE:FOLDER or sftp://USER@MACHINE:PORT/FOLDER
prepare_sftp() {
  local host port=22 key="$BOX_DIR/secrets/backup_ssh_key" name='[A-Za-z0-9][A-Za-z0-9._-]*'
  if [[ "$BACKUP_REPO" =~ ^sftp://$name@($name)(:([0-9]+))?/[^[:space:]]+$ ]]; then host=${BASH_REMATCH[1]}; port=${BASH_REMATCH[3]:-22}
  elif [[ "$BACKUP_REPO" =~ ^sftp:$name@($name):[^[:space:]]+$ ]]; then host=${BASH_REMATCH[1]}
  else die '--repo: for SFTP, write sftp:USER@MACHINE:/FOLDER, or sftp://USER@MACHINE:PORT//FOLDER'; fi
  if [ ! -s "$key" ]; then
    docker run --rm --network none --entrypoint ssh-keygen -v "$BOX_DIR/secrets:/keys" "$(pin RESTIC)" -q -t ed25519 -N '' -C hearthold-box -f /keys/backup_ssh_key </dev/null || die 'could not make a key'
    chmod 600 "$key" "$key.pub"
  fi
  install -m 600 /dev/null "$BOX_DIR/secrets/backup_ssh_hosts.new"
  docker run --rm --entrypoint ssh-keyscan "$(pin RESTIC)" -T 20 -p "$port" "$host" 2>/dev/null </dev/null > "$BOX_DIR/secrets/backup_ssh_hosts.new" || true
  [ -s "$BOX_DIR/secrets/backup_ssh_hosts.new" ] || die '%s does not answer by SFTP (port %s): is it on, and is SFTP allowed there? Nothing was changed' "$host" "$port"
  known_machine "$host"
}
fingerprints() { # FILE of secrets/
  docker run --rm --network none --entrypoint ssh-keygen -v "$BOX_DIR/secrets:/keys:ro" "$(pin RESTIC)" -lf "/keys/$1" </dev/null | awk '{print "  " $2 " " $NF}' | sort
}
# The identity just read, against the one kept: known keys stay as they are, others are accepted by a person only.
known_machine() { # NAME
  local a old="$BOX_DIR/secrets/backup_ssh_hosts" new="$BOX_DIR/secrets/backup_ssh_hosts.new" rc=0
  # 0 the same machine, 1 another one, 2 an address never used. A kind of key never seen is not added: it proves nothing.
  awk 'NR == FNR {if (/^[^#]/) {kept[$1 " " $2] = $3; seen[$1] = 1}; next}
    /^[^#]/ {if ($1 in seen) was = 1; k = $1 " " $2; if (k in kept) {if (kept[k] == $3) same = 1; else other = 1}}
    END {exit !was ? 2 : (other || !same) ? 1 : 0}' "$([ -s "$old" ] && echo "$old" || echo /dev/null)" "$new" || rc=$?
  case "$rc" in
    0) cat -- "$old" > "$new" ;;
    2) say 'Identity of this machine, kept from now on (to compare with the one it shows, if you wish):'; fingerprints backup_ssh_hosts.new ;;
    *)
      warn '%s is NOT the machine of the first time. If you did not replace or reinstall it, stop here: another machine may be answering in its place.' "$1"
      say 'Before:'; fingerprints backup_ssh_hosts
      say 'Now:'; fingerprints backup_ssh_hosts.new
      [ -t 0 ] || die 'to accept another machine, run this command in a terminal. Nothing was changed'
      read -r -p "$(t 'Type « remplacer » to accept it: ')" a || a=""
      [ "$a" = remplacer ] || die 'nothing was changed' ;;
  esac
  # The other machines stay known: going back to one of them is not a first time.
  if [ "$rc" != 0 ] && [ -s "$old" ]; then a=$(awk 'NR == FNR {here[$1] = 1; next} /^[^#]/ && !($1 in here)' "$new" "$old"); [ -z "$a" ] || printf '%s\n' "$a" >> "$new"; fi
}
allow_key() { # shown until the storage accepts the key
  local rc=1 a
  while :; do
    say '\nThe storage does not know the box yet. Add this line to the authorized keys of the account (on a NAS: the SSH keys of the user, or ~/.ssh/authorized_keys):\n'
    printf '%s\n\n' "$(cat "$BOX_DIR/secrets/backup_ssh_key.pub")"
    [ -t 0 ] || die 'once the line above is added, run the same command again. Nothing was changed'
    read -r -p "$(t 'Enter once it is done (Ctrl+C: stop) ')" a || die 'nothing was changed'
    rc=0; try_repo || rc=$?
    case "$WHY" in *'Permission denied ('*) ;; *) return "$rc" ;; esac
  done
}

RESTORING=0   # 1: « box restore » on a box that has no backup configured, a new one: only looks for backups that exist
setup() {
  local to="" repo="" env="" pwfile="" yes=0 a rc n disk="" PLACE="" foreign=0 last pw="$BOX_DIR/secrets/backup_password"
  while [ $# -gt 0 ]; do
    case "$1" in
      --to) to=${2:?}; shift ;; --disk) disk=${2:?}; shift ;; --repo) repo=${2:?}; shift ;; --env-file) env=${2:?}; shift ;;
      --password-file) pwfile=${2:?}; shift ;; --yes) yes=1 ;;
      *) die 'unknown option: %s (see box backup --help)' "$1" ;;
    esac
    shift
  done
  take_lock; data_there
  if [ -n "$disk" ]; then   # one that « setup » would offer, by its name: /dev/sdb1
    a=$(find_disks | awk -F "$DISK_SEP" -v d="$disk" '$2 == d && $1 != "no"' | head -n 1)
    [ -n "$a" ] || die '--disk: %s is not a disk that can be used here (see box backup setup without options)' "$disk"
    use_disk "$a"; to=$PLACE
  elif [ -z "$to$repo" ]; then
    [ -t 0 ] || die 'give the destination: --to FOLDER, or --repo ADDRESS'
    choose_disk; to=$PLACE
  fi
  if [ -n "$to" ]; then
    case "$to" in /*[!/]*) ;; *) die '--to: an absolute path is expected' ;; esac
    case "$to" in *[\'\"\`\$\\:]*) die '--to: quotes, $, : and backslashes are not accepted' ;; esac
    to=${to%/}
    case "$to/" in "$DATA_DIR/"*|"$BOX_DIR/"*) die '--to: choose a folder outside the box (%s, %s)' "$DATA_DIR" "$BOX_DIR" ;; esac
    [ -d "$(dirname "$to")" ] || die '%s does not exist: is the disk mounted?' "$(dirname "$to")"
    mkdir -p "$to"
    [ -f "$to/config" ] || [ -z "$(ls -A "$to")" ] || die '%s already holds other files: choose an empty folder' "$to"
    [ "$(stat -c %d "$to")" != "$(stat -c %d "$DATA_DIR")" ] || warn '%s is on the same disk as the data: it does not protect from a disk failure or a theft' "$to"
    BACKUP_REPO=$to BACKUP_LOCAL=1
    BACKUP_MOUNT=$(findmnt -no TARGET -T "$to" 2>/dev/null) || true
    if [ "$BACKUP_MOUNT" = / ] || ! findmnt -snro TARGET -M "$BACKUP_MOUNT" >/dev/null 2>&1; then BACKUP_MOUNT=""; fi   # only one that « mount » can open again
  else
    case "$repo" in s3:*|rest:https://*|b2:*|azure:*|gs:*|sftp:*) ;; *) die '--repo: an address of restic is expected (s3:…, sftp:…, rest:https://…, b2:…, azure:…)' ;; esac
    BACKUP_REPO=$repo BACKUP_LOCAL=0 BACKUP_MOUNT=""
  fi
  # Tried first, kept only once the storage is open: a typing error must not break backups that work.
  NEW=.new
  trap 'rm -f -- "$BOX_DIR/secrets/backup_password.new" "$BOX_DIR/secrets/backup_env.new" "$BOX_DIR/secrets/backup_ssh_hosts.new"' EXIT
  [ -z "$env" ] || install -m 600 "$env" "$BOX_DIR/secrets/backup_env.new"
  install -m 600 /dev/null "$pw.new"
  if [ -n "$pwfile" ]; then cat -- "$pwfile" > "$pw.new"
  elif [ -s "$pw" ]; then cat -- "$pw" > "$pw.new"
  else new_password > "$pw.new"; fi
  [ "$BACKUP_LOCAL" = 1 ] || say 'Opening %s (a minute at most)' "$BACKUP_REPO"
  case "$BACKUP_REPO" in sftp:*) prepare_sftp ;; esac
  rc=0; try_repo || rc=$?
  case "$BACKUP_REPO$WHY" in sftp:*'Permission denied ('*) rc=0; allow_key || rc=$? ;; esac
  if [ "$rc" = 12 ] && [ -z "$pwfile" ] && [ -t 0 ]; then  # backups of another box, or of this one before a new installation
    say 'There are backups in %s already. Their password is the one written down when they were set up.' "$BACKUP_REPO"
    for n in 1 2 3 4 5; do   # shown while it is typed: it is long, and copied from a paper
      read -r -p "$(t 'Password: ')" a || break
      a="${a#"${a%%[![:space:]]*}"}"; a="${a%"${a##*[![:space:]]}"}"; [ -n "$a" ] || continue
      printf '%s' "$a" > "$pw.new"; rc=0; try_repo || rc=$?
      if [ "$rc" = 12 ]; then as_written "$a" > "$pw.new"; rc=0; try_repo || rc=$?; fi
      [ "$rc" = 12 ] || break
      [ "$n" = 5 ] || say 'This is not their password. Look again, character by character (Ctrl+C: stop).'
    done
  fi
  case "$rc" in   # exit codes of restic
    0) ;;
    10) WHY=$(restic init 2>&1 >/dev/null) || { why; die 'could not prepare the storage %s' "$BACKUP_REPO"; } ;;
    12) if [ "$RESTORING" = 1 ]; then die 'still not their password. Nothing was changed. To try again: sudo box restore'; fi
      die '%s holds backups made with another password: give it with --password-file. Nothing was changed' "$BACKUP_REPO" ;;
    *) why; die '%s cannot be used. Nothing was changed' "$BACKUP_REPO" ;;
  esac
  if ! cmp -s -- "$pw.new" "$pw"; then
    rm -f -- "$NOTED"
    if [ "$rc" = 0 ]; then foreign=1; : > "$NOTED"; chmod 644 "$NOTED"; fi   # given by somebody, who has it
  fi
  mv -- "$pw.new" "$pw"
  [ ! -f "$BOX_DIR/secrets/backup_env.new" ] || mv -- "$BOX_DIR/secrets/backup_env.new" "$BOX_DIR/secrets/backup_env"
  [ ! -f "$BOX_DIR/secrets/backup_ssh_hosts.new" ] || mv -- "$BOX_DIR/secrets/backup_ssh_hosts.new" "$BOX_DIR/secrets/backup_ssh_hosts"
  NEW=""
  install -m 600 /dev/null "$CONF"
  printf 'BACKUP_REPO=%q\nBACKUP_LOCAL=%q\nBACKUP_MOUNT=%q\n' "$BACKUP_REPO" "$BACKUP_LOCAL" "$BACKUP_MOUNT" > "$CONF"
  if [ "$RESTORING" = 1 ]; then : > "$WAITING"; return 0; fi
  rm -f -- "$WAITING"
  timer
  if [ ! -e "$NOTED" ]; then if [ "$yes" = 0 ]; then confirm_password ask; else confirm_password show; fi; fi
  if [ "$foreign" = 1 ]; then
    last=$(date_of latest)
    if [ -n "$last" ]; then
      say 'There are backups of a box here, the last one of %s. To put them back on this box: sudo box restore' "$last"
      say 'Do it BEFORE the next backup (tonight): it would become the last one.'
      return 0
    fi
  fi
  say 'Backups go to %s every night. The first one now: sudo box backup' "$BACKUP_REPO"
}

date_of() { # SNAPSHOT: its day and hour, or nothing
  local at; at=$(restic snapshots "$1" --no-lock --tag hearthold-box --json 2>/dev/null | grep -o '"time":"[^"]*"' | cut -d'"' -f4 | sort | tail -n 1) || true
  [ -z "$at" ] || date -d "$at" '+%Y-%m-%d %H:%M'
}

timer() {
  [ ! -e "$WAITING" ] || return 0
  if [ ! -d /run/systemd/system ]; then warn 'no systemd here: run « box backup » every day yourself'; return 0; fi
  cat > "$UNIT.service" <<EOF
[Unit]
Description=Backup of the Hearthold box
After=docker.service network-online.target
Wants=network-online.target
[Service]
Type=oneshot
Environment=BOX_DIR=$BOX_DIR BOX_LOCK_WAIT=1
ExecStart=/usr/local/bin/box backup
Nice=10
IOSchedulingClass=idle
EOF
  cat > "$UNIT.timer" <<'EOF'
[Unit]
Description=Backup of the Hearthold box, every night
[Timer]
OnCalendar=*-*-* 03:30
RandomizedDelaySec=30min
Persistent=true
[Install]
WantedBy=timers.target
EOF
  chmod 644 "$UNIT.service" "$UNIT.timer"
  systemctl daemon-reload
  systemctl enable --now hearthold-box-backup.timer >/dev/null 2>&1 || warn 'could not start the nightly backup (systemctl status hearthold-box-backup.timer)'
}

# ---------------------------------------------------------------- backup
dump_pg() { # SERVICE NAME (user and database)
  compose exec -T "$1" pg_dump --clean --if-exists --username="$2" --dbname="$2" < /dev/null > "$DUMPS/$2.sql" || die 'could not export the database of %s' "$2"
  tail -n 5 "$DUMPS/$2.sql" | grep -q 'PostgreSQL database dump complete' || die 'the export of the database of %s is incomplete' "$2"
}
count_papers() { compose exec -T paperless-db psql -U paperless -d paperless -Atc 'SELECT count(*) FROM documents_document' < /dev/null | tr -d '\r\n'; }

# SQLite files are copied with SQLite's own backup, safe while the application writes. Same owner and mode as the original.
# shellcheck disable=SC2016  # JavaScript
SQLITE_COPY='const fs = require("node:fs"), path = require("node:path"), { DatabaseSync, backup } = require("node:sqlite");
(async () => { for (const f of fs.readFileSync(0, "utf8").split("\n").filter(Boolean)) {
  const from = "/data/" + f, to = "/data/.backup/sqlite/" + f;
  fs.mkdirSync(path.dirname(to), { recursive: true });
  try { const db = new DatabaseSync(from, { readOnly: true }); await backup(db, to); db.close(); } catch (e) { throw new Error(f + ": " + e.message); }
  const copy = new DatabaseSync(to); const r = copy.prepare("PRAGMA quick_check").get(); copy.close();
  if (Object.values(r)[0] !== "ok") throw new Error("damaged database: " + f);
  const s = fs.statSync(from); fs.chownSync(to, s.uid, s.gid); fs.chmodSync(to, s.mode & 0o777);
} })().catch((e) => { console.error(e.message); process.exit(1); });'
sqlite_files() { # told by their first bytes: Wallos and others keep files of another kind under these names
  local d f dirs=()
  for d in actual wallos/db vaultwarden hearthold; do [ ! -d "$DATA_DIR/$d" ] || dirs+=("$d"); done
  ( cd "$DATA_DIR" && find "${dirs[@]}" -type f \( -name '*.sqlite' -o -name '*.sqlite3' -o -name '*.db' \) ) | while IFS= read -r f; do
    if [ "$(head -c 15 -- "$DATA_DIR/$f" | tr -d '\0')" = 'SQLite format 3' ]; then printf '%s\n' "$f"; fi
  done
}

run() {
  local rc f args=() now
  load_conf || { say 'no backup configured: sudo box backup setup' >&2; exit 3; }
  if [ -e "$WAITING" ]; then   # an empty or half restored box must not become the last backup
    say 'a restoration was begun and not finished: no backup until then. Go on: sudo box restore. Or give it up: sudo box backup setup' >&2; exit 3
  fi
  take_lock; data_there; own_repo
  rm -rf -- "${DUMPS:?}"; mkdir -m 700 "$DUMPS"
  trap 'rm -rf -- "${DUMPS:?}"' EXIT
  say 'Exporting the databases'
  printf 'BOX_VERSION=%q\nAPPS=%q\nCAL_USER=%q\nPAPERS=%q\n' "${BOX_VERSION:-}" "$APPS" "$CAL_USER" "$(count_papers)" > "$DUMPS/box.env"
  dump_pg paperless-db paperless
  if has immich; then dump_pg immich-db immich; fi
  sqlite_files > "$DUMPS/sqlite.list"
  docker run --rm -i --user 0:0 --network none --entrypoint node -v "$DATA_DIR:/data" "$(setting IMG_HEARTHOLD)" -e "$SQLITE_COPY" \
    < "$DUMPS/sqlite.list" || die 'could not copy the SQLite databases'

  while IFS= read -r f; do args+=("--exclude=/data/$f" "--exclude=/data/$f-wal" "--exclude=/data/$f-shm" "--exclude=/data/$f-journal"); done < "$DUMPS/sqlite.list"
  # Phones (data/hearthold/home): not kept, or a restoration would let in again a phone removed since.
  args+=(--exclude=/box/.update --exclude=/data/hearthold/home --exclude=/data/vaultwarden/icon_cache --exclude=/data/paperless/data/log)
  # AdGuard: its settings and its account, not who asked for which site.
  args+=("--exclude=/data/adguard/work/data/querylog.json*" --exclude=/data/adguard/work/data/stats.db --exclude=/data/adguard/work/data/sessions.db)
  # Thumbnails are kept: Immich believes its database, and would not make them again. Its own exports are not needed.
  args+=("--exclude=/data/immich/library/backups/*.sql.gz")
  for f in .hearthold-box .backup paperless/data paperless/media paperless/consume radicale actual wallos hearthold caddy vaultwarden adguard immich/library; do
    [ ! -e "$DATA_DIR/$f" ] || args+=("/data/$f")
  done
  say 'Copying to %s' "$BACKUP_REPO"
  rc=0; tell backup --tag hearthold-box "${args[@]}" /box || rc=$?
  [ "$rc" = 0 ] || { why; die 'the backup is not complete (restic: %s)' "$rc"; }
  date +%s > "$LAST"; chmod 644 "$LAST"

  restic forget --tag hearthold-box --group-by host,tags --keep-daily 7 --keep-weekly 4 --keep-monthly 12 >/dev/null || warn 'old backups could not be removed'
  now=$(date +%s)
  if [ $((now - $(cat "$CHECKED" 2>/dev/null || echo 0))) -gt 604800 ]; then
    say 'Weekly check of the backups'
    restic prune >/dev/null || warn 'the space of old backups could not be freed'
    tell check >/dev/null || { why; die 'this backup is done, but the weekly check of %s failed: storage out of reach, or damaged backups. See the message above; if it comes back, start again in another folder (box backup setup)' "$BACKUP_REPO"; }
    date +%s > "$CHECKED"
  fi
  say 'Backup done.'
}

list() { load_conf || die 'no backup configured: sudo box backup setup'; open_repo; restic snapshots --no-lock --tag hearthold-box; }

# ---------------------------------------------------------------- restore
newer() { local a b; a=$(printf '%s' "$1" | sed 's/-/~/'); b=$(printf '%s' "$2" | sed 's/-/~/'); [ "$a" != "$b" ] && [ "$(printf '%s\n%s\n' "$a" "$b" | sort -V | tail -n 1)" = "$a" ]; }

load_pg() { # SERVICE NAME: into a database just created, before its application ever starts on it
  compose up -d --wait "$1"
  # Immich's own procedure: its extensions must be found while the tables are made.
  sed "s/^SELECT pg_catalog.set_config('search_path', '', false);/SELECT pg_catalog.set_config('search_path', 'public, pg_catalog', true);/" "$FROM/data/.backup/$2.sql" \
    | compose exec -T "$1" psql --username="$2" --dbname="$2" --single-transaction --set ON_ERROR_STOP=on --quiet > /dev/null
}

# Everything is prepared in .restore, closed to other accounts, then only renamed: in the folders of the applications, which
# belong to their own accounts, root would follow a link put there meanwhile. File by file: the folders of the copy belong
# to root, those of the applications must keep their owner.
stage_sqlite() {
  local f to
  while IFS= read -r f; do
    to="$FROM/data/$f"
    [ "$(realpath -m -- "${to%/*}")" = "$(realpath -m -- "$FROM/data")/${f%/*}" ] && [ -d "${to%/*}" ] || return 1
    cp -a --remove-destination -- "$FROM/data/.backup/sqlite/$f" "$to" || return 1
  done < "$FROM/data/.backup/sqlite.list"
}
# Folders that the backup leaves out: empty again, with the owner and mode they have now.
stage_folders() { # APP
  local f
  [ -d "$DATA_DIR/$1" ] || return 0
  ( cd "$DATA_DIR/$1" && find . -mindepth 1 -maxdepth 1 -type d -print0 ) | while IFS= read -r -d '' f; do
    if [ -e "$FROM/data/$1/$f" ] || [ -L "$FROM/data/$1/$f" ]; then continue; fi
    mkdir "$FROM/data/$1/$f"; chown --reference="$DATA_DIR/$1/$f" "$FROM/data/$1/$f"; chmod --reference="$DATA_DIR/$1/$f" "$FROM/data/$1/$f"
  done
}

STOPPED=0
restore_notice() {
  local rc=$?
  if [ "$STOPPED" = 1 ] && [ "$rc" != 0 ]; then
    t '\nThe restoration did not finish: the box may be stopped. Nothing is deleted: what was there before is in\n%s\nTo try again: sudo box restore\n' "$ASIDE" >&2
  else rm -rf -- "${FROM:?}"; fi
}

restore() {
  local id=latest yes=0 a d f now need free missing="" installed=$APPS
  while [ $# -gt 0 ]; do
    case "$1" in --snapshot) id=${2:?}; shift ;; --yes) yes=1 ;; *) die 'unknown option: %s (see box backup --help)' "$1" ;; esac
    shift
  done
  if ! load_conf; then   # a new box: find the backups first
    if [ "$yes" = 1 ] || [ ! -t 0 ]; then die 'no backup configured: sudo box backup setup (give the folder that holds the backups, and their password)'; fi
    RESTORING=1; setup; RESTORING=0
  fi
  take_lock; data_there
  # The folders are renamed, which a disk mounted inside would prevent, once the box is stopped.
  a=$(awk -v d="$(printf '%s' "$DATA_DIR/" | sed 's/ /\\040/g')" 'index($2, d) == 1 {print $2; exit}' /proc/mounts)
  [ -z "$a" ] || die 'a disk is mounted inside the data folder (%s): this command cannot put a backup in place in that case. Nothing was changed' "$a"
  own_repo
  need=$(restic stats "$id" --tag hearthold-box --mode restore-size --json 2>/dev/null | sed -n 's/.*"total_size":\([0-9]*\).*/\1/p') || need=""
  [ -n "$need" ] || die 'no such backup: %s (see box backup list). Nothing was changed' "$id"
  need=$((need * 11 / 10485760 + 1024)); free=$(df -Pm "$DATA_DIR" | awk 'NR==2 {print $4}')
  [ "$free" -ge "$need" ] || die '%s MB needed in %s, %s free: the backup is put next to what the box holds. Nothing was changed' "$need" "$DATA_DIR" "$free"
  FROM="$DATA_DIR/.restore"; ASIDE="$DATA_DIR/.replaced-$(date -u +%Y%m%d-%H%M%S)"
  rm -rf -- "${FROM:?}"; mkdir -m 700 "$FROM"
  trap restore_notice EXIT
  # Everything that can stop is looked at before the copy, which may take hours.
  local BOX_VERSION_HERE=${BOX_VERSION:-} CAL_USER_HERE=$CAL_USER
  restic dump "$id" --tag hearthold-box /data/.backup/box.env > "$FROM/box.env" || die 'this backup holds no database: nothing was changed'
  # shellcheck disable=SC1091
  . "$FROM/box.env"
  rm -f -- "$FROM/box.env"
  if [ -n "$BOX_VERSION" ] && [ -n "$BOX_VERSION_HERE" ] && newer "$BOX_VERSION" "$BOX_VERSION_HERE"; then
    die 'this backup comes from version %s, the box is in %s: update the box first. Nothing was changed' "$BOX_VERSION" "$BOX_VERSION_HERE"
  fi
  for a in $APPS; do case " $installed " in *" $a "*) ;; *) missing="$missing $a" ;; esac; done
  [ -z "$missing" ] || die 'the backup holds applications that are not installed here. First: sudo box apps add%s, then again: sudo box restore. Nothing was changed' "$missing"
  if [ "$yes" = 0 ]; then
    [ -t 0 ] || die 'no terminal to ask: use --yes'
    say 'Backup of %s, %s papers.' "$(date_of "$id")" "$PAPERS"
    t 'The box goes back to it. What it holds now is set aside in %s, not deleted. Type « restaurer » to go on: ' "$ASIDE"
    read -r a || a=""; [ "$a" = restaurer ] || die 'nothing was changed'
  fi
  say 'Reading the backup (the box keeps running)'
  MODE=rw tell restore "$id" --tag hearthold-box --target /data/.restore || { why; die 'the backup could not be read: nothing was changed'; }
  [ -s "$FROM/data/.backup/paperless.sql" ] || die 'this backup holds no database: nothing was changed'
  [ -z "$(find "$FROM/box" -type l | head -1)" ] || die 'this backup holds links among the settings of the box, which never makes any: nothing was changed'
  stage_sqlite || die 'the databases of this backup do not fit its folders: nothing was changed'

  say 'Putting the data in place'
  : > "$WAITING"
  STOPPED=1
  compose down --remove-orphans
  mkdir -m 700 "$ASIDE" "$ASIDE/box"
  for d in $APPS hearthold caddy; do
    [ -d "$FROM/data/$d" ] || continue
    stage_folders "$d"
    [ ! -e "$DATA_DIR/$d" ] || mv -T -- "$DATA_DIR/$d" "$ASIDE/$d"
    mv -T -- "$FROM/data/$d" "$DATA_DIR/$d"
  done
  # Accounts and keys go with the data. The settings of this machine (address, domain, versions) stay.
  for d in secrets radicale hearthold home; do
    [ -d "$FROM/box/$d" ] || continue
    cp -a -- "$BOX_DIR/$d" "$ASIDE/box/$d"
  done
  # An application that this box has and the backup has not keeps its data, so its passwords too (files named APP_…).
  for f in "$FROM"/box/secrets/*; do
    a=${f##*/}; a=${a%%_*}
    case " backup $installed " in *" $a "*) case " paperless hearthold $APPS " in *" $a "*) ;; *) continue ;; esac ;; esac
    cp -a -- "$f" "$BOX_DIR/secrets/"
  done
  if has radicale && [ -d "$FROM/box/radicale" ]; then
    cp -a -- "$FROM/box/radicale/." "$BOX_DIR/radicale/"
    chown --reference="$ASIDE/box/radicale/users" "$BOX_DIR/radicale/users"; chmod 600 "$BOX_DIR/radicale/users"   # wider in a backup of the 0.9
  fi
  if [ -d "$FROM/box/hearthold" ]; then
    # extra.json holds the addresses of the machine: this one's stay. written.json tells which addresses in the
    # configuration were written by the box, so that they follow this machine and those changed by hand stay.
    [ -e "$FROM/box/hearthold/written.json" ] || [ ! -e "$FROM/box/hearthold/extra.json" ] || cp -a -- "$FROM/box/hearthold/extra.json" "$FROM/box/hearthold/written.json"
    rm -f -- "$FROM/box/hearthold/extra.json"
    cp -a -- "$FROM/box/hearthold/." "$BOX_DIR/hearthold/"
    chown -Rh root:root "$BOX_DIR/hearthold"   # see root_only in install.sh; up to 0.8 it belonged to the uid of Hearthold
  fi
  if [ -f "$FROM/box/home/hearthold-box-root.crt" ] && [ -f "$BOX_DIR/home/hearthold-box-root.crt" ]; then cp -a -- "$FROM/box/home/hearthold-box-root.crt" "$BOX_DIR/home/"; fi
  [ "$CAL_USER" = "$CAL_USER_HERE" ] || sed -i "s/^CAL_USER=.*/CAL_USER=$CAL_USER/" "$BOX_DIR/state.env"

  say 'Loading the databases'
  load_pg paperless-db paperless || die 'the database of Paperless could not be loaded'
  if has immich; then load_pg immich-db immich || die 'the database of Immich could not be loaded'; fi
  compose run --rm --no-deps -T --user 0:0 -v "$BOX_DIR/hearthold:/out" -e BOX_CONFIG=/out/config/hearthold.json -e BOX_EXTRA=/out/extra.json \
    -e BOX_WRITTEN=/out/written.json hearthold box-wire config < /dev/null || warn 'the links given by the assistant may lead to the former address: sudo box setup corrects them'
  say 'Starting the box'
  compose up -d --wait || die 'an application does not start: see box logs'
  STOPPED=0
  now=$(count_papers)   # more is normal: papers waiting in « consume » when the backup was made
  [ "$now" -ge "$PAPERS" ] || warn 'there were %s papers when the backup was made, Paperless now has %s' "$PAPERS" "$now"
  rm -f -- "$WAITING"; timer
  say 'The box is back to the backup: %s papers.' "$PAPERS"
  say 'The passwords are those of the backup: sudo box secrets share. The phones that showed the home screen are to be connected again: sudo box devices add'
  say "What it held before is in %s. Once you do not need it: sudo rm -rf '%s'" "$ASIDE" "$ASIDE"
}

usage() {
  if [ "$MSG_LANG" = fr ]; then cat <<'EOF'
box backup                     sauvegarde maintenant (chaque nuit toute seule, une fois réglée)
box backup setup               choisir où vont les sauvegardes, et les démarrer ; montre les disques branchés
    --disk DEVICE              un de ces disques, par son nom (/dev/sdb1)
    --to FOLDER                un dossier sur un autre disque (NAS déjà monté)
    --repo ADDRESS             un stockage distant, écrit comme pour restic (s3:…, sftp:…, rest:https://…, b2:…, azure:…)
    --env-file FILE            clés du stockage distant (AWS_ACCESS_KEY_ID=…), gardées dans les secrets de la box
    --password-file FILE       mot de passe de sauvegardes qui existent déjà
    --yes                      aucune question
box backup password            le mot de passe des sauvegardes, à noter ailleurs que sur la box
box backup list                sauvegardes disponibles
box restore                    remet la dernière sauvegarde ; ce que la box contient maintenant est mis de côté (box neuve : cherche le disque)
    --snapshot ID              une autre sauvegarde de la liste
    --yes                      aucune question
EOF
  else cat <<'EOF'
box backup                     back up now (every night by itself, once set up)
box backup setup               choose where backups go, and start them; shows the disks plugged in
    --disk DEVICE              one of these disks, by its name (/dev/sdb1)
    --to FOLDER                a folder on another disk (NAS already mounted)
    --repo ADDRESS             a remote storage, as restic names it (s3:…, sftp:…, rest:https://…, b2:…, azure:…)
    --env-file FILE            keys of the remote storage (AWS_ACCESS_KEY_ID=…), kept in the secrets of the box
    --password-file FILE       password of backups that exist already
    --yes                      no question
box backup password            the password of the backups, to write down outside the box
box backup list                backups available
box restore                    put the latest backup back; what the box holds now is set aside (new box: looks for the disk)
    --snapshot ID              another backup of the list
    --yes                      no question
EOF
  fi
}

case "${1:-run}" in
  run) run ;;
  setup) shift; setup "$@" ;;
  list) list ;;
  password) password ;;
  restore) shift; restore "$@" ;;
  timer) if load_conf; then timer; fi ;;   # by install.sh: « box uninstall » takes the nightly backup away
  -h|--help|help) usage ;;
  *) usage >&2; exit 2 ;;
esac
