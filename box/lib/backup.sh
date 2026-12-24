#!/usr/bin/env bash
# box backup, box restore: encrypted copies of the box with restic, on another disk or in a remote storage.
#   backup.sh run | setup [OPTIONS] | list | restore [OPTIONS]       (called by « box », as root)
# The box keeps running during a backup: databases are exported first, files are copied next. A file added in between is
# harmless; a database line without its file would be a loss.
# Exit codes of « run », read by « box update »: 0 done, 3 no backup configured, 4 another command holds the box, 1 failed.
set -euo pipefail
umask 077   # not enough alone: rights inherited from a folder (default ACL) win over it, so what is private also gets its mode
BOX_DIR=${BOX_DIR:-/opt/hearthold-box}
CONF="$BOX_DIR/backup.env"            # BACKUP_REPO (and BACKUP_LOCAL=1 for a folder, BACKUP_MOUNT its disk); an address may hold a password (rest:https://user:…)
LAST="$BOX_DIR/backup.last"           # date of the last backup that worked, seconds
CHECKED="$BOX_DIR/backup.checked"     # same, for the weekly check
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
  [ ! -s "$env$NEW" ] || env="$env$NEW"
  [ ! -s "$env" ] || args+=(--env-file "$env")
  [ ! -t 1 ] || args+=(-t)
  docker "${args[@]}" "$(pin RESTIC)" "$@"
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
  restic cat config --no-lock >/dev/null || die 'the backup in %s cannot be opened (storage out of reach, or wrong password)' "$BACKUP_REPO"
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
setup() {
  local to="" repo="" env="" pwfile="" yes=0 a rc disk="" PLACE="" pw="$BOX_DIR/secrets/backup_password"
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
    case "$repo" in s3:*|rest:https://*|b2:*|azure:*|gs:*) ;; *) die '--repo: an address of restic is expected (s3:…, rest:https://…, b2:…, azure:…)' ;; esac
    BACKUP_REPO=$repo BACKUP_LOCAL=0 BACKUP_MOUNT=""
  fi
  # Tried first, kept only once the storage is open: a typing error must not break backups that work.
  NEW=.new
  trap 'rm -f -- "$BOX_DIR/secrets/backup_password.new" "$BOX_DIR/secrets/backup_env.new"' EXIT
  [ -z "$env" ] || install -m 600 "$env" "$BOX_DIR/secrets/backup_env.new"
  install -m 600 /dev/null "$pw.new"
  if [ -n "$pwfile" ]; then cat -- "$pwfile" > "$pw.new"
  elif [ -s "$pw" ]; then cat -- "$pw" > "$pw.new"
  else head -c 24 /dev/urandom | base64 | tr '+/' '-_' | tr -d '=\n' > "$pw.new"; fi
  rc=0; restic cat config --no-lock >/dev/null 2>&1 || rc=$?
  if [ "$rc" = 12 ] && [ -z "$pwfile" ] && [ -t 0 ]; then  # backups of another box, or of this one before a new installation
    read -r -s -p "$(t '%s holds backups already. Their password: ' "$BACKUP_REPO")" a || a=""; echo
    printf '%s' "$a" > "$pw.new"
    rc=0; restic cat config --no-lock >/dev/null 2>&1 || rc=$?
  fi
  case "$rc" in   # exit codes of restic
    0) ;;
    10) restic init >/dev/null || die 'could not prepare the storage %s' "$BACKUP_REPO" ;;
    12) die '%s holds backups made with another password: give it with --password-file. Nothing was changed' "$BACKUP_REPO" ;;
    *) restic cat config --no-lock >/dev/null || die '%s is out of reach (address, keys or network). Nothing was changed' "$BACKUP_REPO" ;;
  esac
  mv -- "$pw.new" "$pw"
  [ ! -f "$BOX_DIR/secrets/backup_env.new" ] || mv -- "$BOX_DIR/secrets/backup_env.new" "$BOX_DIR/secrets/backup_env"
  NEW=""
  install -m 600 /dev/null "$CONF"
  printf 'BACKUP_REPO=%q\nBACKUP_LOCAL=%q\nBACKUP_MOUNT=%q\n' "$BACKUP_REPO" "$BACKUP_LOCAL" "$BACKUP_MOUNT" > "$CONF"
  say 'Password of the backups: %s' "$(cat "$pw")"
  say 'WRITE IT DOWN OUTSIDE THE BOX (paper, phone): without it, nobody can read the backups, not even you.'
  if [ "$yes" = 0 ] && [ -t 0 ]; then
    a=""; while [ "$a" != "$(tail -c 4 "$pw")" ]; do read -r -p "$(t "Once it is written down, type its last 4 characters: ")" a || die 'not confirmed: run « box backup setup » again'; done
  fi
  timer
  say 'Backups go to %s every night. The first one now: sudo box backup' "$BACKUP_REPO"
}

timer() {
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
  rc=0; restic backup --tag hearthold-box "${args[@]}" /box || rc=$?
  [ "$rc" = 0 ] || die 'the backup is not complete (restic: %s)' "$rc"
  date +%s > "$LAST"; chmod 644 "$LAST"

  restic forget --tag hearthold-box --group-by host,tags --keep-daily 7 --keep-weekly 4 --keep-monthly 12 >/dev/null || warn 'old backups could not be removed'
  now=$(date +%s)
  if [ $((now - $(cat "$CHECKED" 2>/dev/null || echo 0))) -gt 604800 ]; then
    say 'Weekly check of the backups'
    restic prune >/dev/null || warn 'the space of old backups could not be freed'
    restic check >/dev/null || die 'this backup is done, but the weekly check of %s failed: storage out of reach, or damaged backups. See the message above; if it comes back, start again in another folder (box backup setup)' "$BACKUP_REPO"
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
  local id=latest yes=0 a d f now need free installed=$APPS
  while [ $# -gt 0 ]; do
    case "$1" in --snapshot) id=${2:?}; shift ;; --yes) yes=1 ;; *) die 'unknown option: %s (see box backup --help)' "$1" ;; esac
    shift
  done
  load_conf || die 'no backup configured: sudo box backup setup (give the folder that holds the backups, and their password)'
  take_lock; data_there
  # The folders are renamed, which a disk mounted inside would prevent, once the box is stopped.
  a=$(awk -v d="$(printf '%s' "$DATA_DIR/" | sed 's/ /\\040/g')" 'index($2, d) == 1 {print $2; exit}' /proc/mounts)
  [ -z "$a" ] || die 'a disk is mounted inside the data folder (%s): this command cannot put a backup in place in that case. Nothing was changed' "$a"
  own_repo
  need=$(restic stats "$id" --tag hearthold-box --mode restore-size --json | sed -n 's/.*"total_size":\([0-9]*\).*/\1/p')
  [ -n "$need" ] || die 'no such backup: %s (see box backup list). Nothing was changed' "$id"
  need=$((need * 11 / 10485760 + 1024)); free=$(df -Pm "$DATA_DIR" | awk 'NR==2 {print $4}')
  [ "$free" -ge "$need" ] || die '%s MB needed in %s, %s free: the backup is put next to what the box holds. Nothing was changed' "$need" "$DATA_DIR" "$free"
  FROM="$DATA_DIR/.restore"; ASIDE="$DATA_DIR/.replaced-$(date -u +%Y%m%d-%H%M%S)"
  rm -rf -- "${FROM:?}"; mkdir -m 700 "$FROM"
  trap restore_notice EXIT
  say 'Reading the backup (the box keeps running)'
  MODE=rw restic restore "$id" --tag hearthold-box --target /data/.restore || die 'the backup could not be read: nothing was changed'
  [ -s "$FROM/data/.backup/paperless.sql" ] || die 'this backup holds no database: nothing was changed'
  local BOX_VERSION_HERE=${BOX_VERSION:-} CAL_USER_HERE=$CAL_USER
  # shellcheck disable=SC1091
  . "$FROM/data/.backup/box.env"
  if [ -n "$BOX_VERSION" ] && [ -n "$BOX_VERSION_HERE" ] && newer "$BOX_VERSION" "$BOX_VERSION_HERE"; then
    die 'this backup comes from version %s, the box is in %s: update the box first. Nothing was changed' "$BOX_VERSION" "$BOX_VERSION_HERE"
  fi
  [ -z "$(find "$FROM/box" -type l | head -1)" ] || die 'this backup holds links among the settings of the box, which never makes any: nothing was changed'
  for a in $APPS; do
    case " $installed " in *" $a "*) ;; *) die 'the backup holds « %s », which is not installed: sudo box apps add %s first. Nothing was changed' "$a" "$a" ;; esac
  done
  stage_sqlite || die 'the databases of this backup do not fit its folders: nothing was changed'
  if [ "$yes" = 0 ]; then
    [ -t 0 ] || die 'no terminal to ask: use --yes'
    t 'The box goes back to this backup (%s papers). What it holds now is set aside in %s, not deleted. Type « restaurer » to go on: ' "$PAPERS" "$ASIDE"
    read -r a || a=""; [ "$a" = restaurer ] || die 'nothing was changed'
  fi

  say 'Putting the data in place'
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
  say 'The box is back to the backup: %s papers.' "$PAPERS"
  say "What it held before is in %s. Once you do not need it: sudo rm -rf '%s'" "$ASIDE" "$ASIDE"
}

usage() {
  if [ "$MSG_LANG" = fr ]; then cat <<'EOF'
box backup                     sauvegarde maintenant (chaque nuit toute seule, une fois réglée)
box backup setup               choisir où vont les sauvegardes, et les démarrer ; montre les disques branchés
    --disk DEVICE              un de ces disques, par son nom (/dev/sdb1)
    --to FOLDER                un dossier sur un autre disque (NAS déjà monté)
    --repo ADDRESS             un stockage distant, écrit comme pour restic (s3:…, rest:https://…, b2:…, azure:…)
    --env-file FILE            clés du stockage distant (AWS_ACCESS_KEY_ID=…), gardées dans les secrets de la box
    --password-file FILE       mot de passe de sauvegardes qui existent déjà
    --yes                      aucune question
box backup list                sauvegardes disponibles
box restore                    remet la dernière sauvegarde ; ce que la box contient maintenant est mis de côté
    --snapshot ID              une autre sauvegarde de la liste
    --yes                      aucune question
EOF
  else cat <<'EOF'
box backup                     back up now (every night by itself, once set up)
box backup setup               choose where backups go, and start them; shows the disks plugged in
    --disk DEVICE              one of these disks, by its name (/dev/sdb1)
    --to FOLDER                a folder on another disk (NAS already mounted)
    --repo ADDRESS             a remote storage, as restic names it (s3:…, rest:https://…, b2:…, azure:…)
    --env-file FILE            keys of the remote storage (AWS_ACCESS_KEY_ID=…), kept in the secrets of the box
    --password-file FILE       password of backups that exist already
    --yes                      no question
box backup list                backups available
box restore                    put the latest backup back; what the box holds now is set aside
    --snapshot ID              another backup of the list
    --yes                      no question
EOF
  fi
}

case "${1:-run}" in
  run) run ;;
  setup) shift; setup "$@" ;;
  list) list ;;
  restore) shift; restore "$@" ;;
  timer) if load_conf; then timer; fi ;;   # by install.sh: « box uninstall » takes the nightly backup away
  -h|--help|help) usage ;;
  *) usage >&2; exit 2 ;;
esac
