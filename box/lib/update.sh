#!/usr/bin/env bash
# box update: install a newer release of the box, or put everything back as it was. Run by « box update », as root.
# New versions convert their databases, and an older image cannot always read them again: going back means restoring the
# data, not only the images. So: stop, copy, install the new version closed to the network, check, and only then open.
#
#   $BOX_DIR/.update/    phase (what is under way), journal, this script, new/ (the archive), before/ (box files), failed-DATE/
#   $DATA_DIR/.update/   before/ (data), failed-DATE/      on the disk of the data, so that going back is a rename
set -euo pipefail
umask 077
BOX_DIR=${BOX_DIR:-/opt/hearthold-box}
WORK="$BOX_DIR/.update"
REPO=hearthold-app/hearthold
LOCK=/run/hearthold-box.lock
PROJECT=hearthold-box
# Files that applications add, move or delete: hard links are enough, and take no room. They do not cover a file rewritten in
# place. Checked: Paperless 3.6 never rewrites an original (only an archive or thumbnail made again on request); Immich 4.0
# rewrites its small marker files.
LINKED="paperless/media paperless/consume paperless/export immich/library"
SKIPPED="immich/models immich/cache"    # downloaded or computed again
UNIT=/etc/systemd/system/hearthold-box-update
WAIT_DAYS=3    # automatic updates: a bad release has time to be withdrawn
AUTO=0 AUTO_SET="" YES=0 CHECK=0 FORCE=0 SKIP_BACKUP=0 ARCHIVE="" UNSIGNED=0

usage() {
  if [ "$MSG_LANG" = fr ]; then cat <<'EOT'
box update             installe la dernière version : sauvegarde, installation, contrôles ; tout est remis si un contrôle échoue
  auto on | off        toute seule, la nuit, 3 jours après une version (demande « box backup setup ») ; box status dit le résultat
  --check              dit seulement si une version plus récente existe
  --yes                aucune question
  --force              même si une application ne va pas bien maintenant (la mise à jour est peut-être la réparation)
  --skip-backup        même si « box backup » échoue (la copie locale est faite quand même)
  --archive FILE       un hearthold-box-VERSION.tar.gz déjà téléchargé, avec son .sigstore.json à côté
  --unsigned           avec --archive : ne vérifie pas la signature (essais seulement)
EOT
  else cat <<'EOT'
box update             install the latest release: backup, installation, checks; everything is put back if a check fails
  auto on | off        by itself, at night, 3 days after a release (needs « box backup setup »); box status tells the result
  --check              only say whether a newer release exists
  --yes                no question
  --force              even if an application is not healthy now (the update may be the repair)
  --skip-backup        even if « box backup » fails (the local copy is still made)
  --archive FILE       a hearthold-box-VERSION.tar.gz already downloaded, with its .sigstore.json next to it
  --unsigned           with --archive: do not check the signature (tests only)
EOT
  fi
}
# shellcheck source=box/lib/i18n.sh
. "${BASH_SOURCE[0]%/*}/i18n.sh"; load_lang "$(sed -n 's/^BOX_LANG=//p' "$BOX_DIR/state.env" 2>/dev/null || true)"

compose() { docker compose --project-directory "$BOX_DIR" -f "$BOX_DIR/compose.yaml" --env-file "$BOX_DIR/.env" "$@"; }
setting() { sed -n "s/^$1=//p" "$BOX_DIR/.env" | head -n 1; }
phase() { cat "$WORK/phase" 2>/dev/null || true; }
set_phase() { sync; printf '%s\n' "$1" > "$WORK/phase.new"; chmod 644 "$WORK/phase.new"; mv "$WORK/phase.new" "$WORK/phase"; sync; }
pin() { awk -v n="$2" '$1 == n {print $2}' "$1"; }                                        # LOCKFILE NAME → image
has_word() { case " $1 " in *" $2 "*) return 0 ;; *) return 1 ;; esac; }
# 0.9.0-alpha.2 < 0.9.0: « ~ » sorts before the end of the line.
newer() { [ "$1" != "$2" ] && [ "$(printf '%s\n%s\n' "$1" "$2" | sed 's/-/~/' | sort -V | tail -n 1 | sed 's/~/-/')" = "$1" ]; }

# ---------------------------------------------------------------- state of the box
# Every service of the applications installed is running, and healthy when it can tell.
unhealthy() {
  local svc line all
  all=$(compose ps -a --format '{{.Service}}|{{.State}}|{{.Health}}') || { echo "docker"; return; }
  for svc in $(compose config --services); do
    line=$(printf '%s\n' "$all" | grep -m1 "^$svc|" || true)
    case "$line" in "$svc|running|"|"$svc|running|healthy") ;; *) printf '%s ' "$svc" ;; esac
  done
}
# Papers outside the trash (which Paperless empties by itself). Empty when the database does not answer.
papers() {
  compose exec -T paperless-db psql -U paperless -d paperless -Atc \
    "SELECT count(*) FROM documents_document d WHERE to_jsonb(d)->>'deleted_at' IS NULL" 2>/dev/null </dev/null | tr -d '\r\n' || true
}
starts() { docker ps -aq --filter "label=com.docker.compose.project=$PROJECT" | sort | xargs -r docker inspect -f '{{.Name}} {{.State.StartedAt}} {{.RestartCount}}'; }
stop_all() {
  local ids
  ids=$(docker ps -aq --filter "label=com.docker.compose.project=$PROJECT") || return 1
  [ -z "$ids" ] && return 0
  # shellcheck disable=SC2086  # one word per container
  docker stop -t 120 $ids >/dev/null && docker rm -f $ids >/dev/null
}

check_new() {
  local bad="" before name url code now
  for _ in $(seq 1 36); do bad=$(unhealthy); [ -z "$bad" ] && break; sleep 5; done
  [ -z "$bad" ] || { warn 'not healthy: %s' "$bad"; return 1; }
  before=$(starts); sleep 15
  [ "$(starts)" = "$before" ] || { warn 'a container keeps restarting'; return 1; }
  # Through Caddy, which listens on this machine only for now.
  while read -r name url; do
    code=$(curl -sk -o /dev/null --max-time 20 --connect-to "::127.0.0.1:" -w '%{http_code}' "$url") || code=000
    case "$code" in 000|5??) warn '%s does not answer (%s: %s)' "$name" "$url" "$code"; return 1 ;; esac
  done < <(urls)
  now=$(papers)
  if [ -n "$PAPERS" ] && { [ -z "$now" ] || [ "$now" -lt "$PAPERS" ]; }; then warn 'Paperless had %s papers, it now has %s' "$PAPERS" "${now:-none that can be counted}"; return 1; fi
}
urls() { # name and address of what Caddy serves
  local a v
  # shellcheck disable=SC1091
  ( . "$BOX_DIR/state.env"; for a in home hearthold $APPS; do v="URL_$(printf '%s' "$a" | tr '[:lower:]' '[:upper:]')"; [ -z "${!v:-}" ] || printf '%s %s\n' "$a" "${!v}"; done )
}

# ---------------------------------------------------------------- copy, and way back
# Folders of the applications in the data folder, as the compose files name them.
# shellcheck disable=SC2016  # the text ${DATA_DIR}, as written in the file
data_names() { sed -n 's#^ *- \${DATA_DIR}/\([A-Za-z0-9_-]*\).*#\1#p' "$@" | sort -u; }

copy_data() {
  local d child rel to="$DATA_DIR/.update/before"
  mkdir -p "$to"; : > "$WORK/data.old"; : > "$WORK/kept"
  data_names "$BOX_DIR/compose.yaml" "$WORK/new/compose.yaml" > "$WORK/data.all"
  while read -r d; do
    [ -d "$DATA_DIR/$d" ] || continue
    mkdir "$to/$d"
    while IFS= read -r -d '' child; do
      rel="$d/${child##*/}"
      if has_word "$SKIPPED" "$rel"; then printf '%s\n' "$rel" >> "$WORK/kept"
      elif has_word "$LINKED" "$rel"; then
        if ! cp -al -- "$child" "$to/$d/" 2>/dev/null; then
          rm -rf -- "${to:?}/$rel"; printf '%s\n' "$rel" >> "$WORK/kept"
          warn '%s: this disk has no hard links, no local copy of it (the update does not touch these files on purpose)' "$rel"
        fi
      else cp -a --reflink=auto -- "$child" "$to/$d/"; fi
    done < <(find "$DATA_DIR/$d" -mindepth 1 -maxdepth 1 -print0)
    chown --reference="$DATA_DIR/$d" "$to/$d"; chmod --reference="$DATA_DIR/$d" "$to/$d"
    printf '%s\n' "$d" >> "$WORK/data.old"
  done < "$WORK/data.all"
}
copy_box() {
  mkdir -p "$WORK/before"; chmod 700 "$WORK/before"
  box_names > "$WORK/box.old"
  while IFS= read -r d; do cp -a -- "$BOX_DIR/$d" "$WORK/before/"; done < "$WORK/box.old"
}
box_names() { find "$BOX_DIR" -mindepth 1 -maxdepth 1 ! -name .update -printf '%f\n' | sort; }
copied_size_mb() {
  local x args=()
  for x in $LINKED $SKIPPED; do args+=("--exclude=$DATA_DIR/$x"); done
  data_names "$BOX_DIR/compose.yaml" | while read -r d; do [ ! -d "$DATA_DIR/$d" ] || printf '%s\0' "$DATA_DIR/$d"; done \
    | du -smc "${args[@]}" --files0-from=- | tail -n 1 | cut -f1
}

# Renames only, never writing into a file: the copy may share files with the state set aside. Can be cut at any point and
# run again: a name still in BEFORE is not restored yet.
put_back() { # ROOT BEFORE FAILED OLD_NAMES ALL_NAMES
  local n
  mkdir -p "$3" && chmod 700 "$3" || return 1
  while IFS= read -r n; do
    if [ -e "$2/$n" ]; then
      if [ -e "$1/$n" ]; then mv -T -- "$1/$n" "$3/$n" || return 1; fi
      mv -T -- "$2/$n" "$1/$n" || return 1
    elif ! grep -qxF -- "$n" "$4" && [ -e "$1/$n" ]; then mv -T -- "$1/$n" "$3/$n" || return 1; fi
  done < "$5"
}

restore() {
  local failed now
  failed="failed-$STAMP"
  if [ "$(phase)" = installing ]; then
    now=$(papers)
    stop_all || return 1
    { box_names; cat "$WORK/box.old"; } | sort -u > "$WORK/box.all" || return 1
    printf 'PAPERS_LATER=%q\n' "$now" >> "$WORK/journal"; PAPERS_LATER=$now
    set_phase restoring || return 1
  fi
  stop_all || return 1
  put_back "$DATA_DIR" "$DATA_DIR/.update/before" "$DATA_DIR/.update/$failed" "$WORK/data.old" "$WORK/data.all" || return 1
  while read -r now; do
    if [ -e "$DATA_DIR/.update/$failed/$now" ] && [ ! -e "$DATA_DIR/$now" ]; then mv -T -- "$DATA_DIR/.update/$failed/$now" "$DATA_DIR/$now" || return 1; fi
  done < "$WORK/kept"
  put_back "$BOX_DIR" "$WORK/before" "$WORK/$failed" "$WORK/box.old" "$WORK/box.all" || return 1
  install -m 755 "$BOX_DIR/box" /usr/local/bin/box || return 1
  [ ! -f "$WORK/update.log" ] || cp "$WORK/update.log" "$WORK/$failed/" || return 1
  set_phase restored
}

clean() { rm -rf -- "${DATA_DIR:?}/.update/before" "$WORK/before" "$WORK/new" "$WORK/download"; rmdir -- "$DATA_DIR/.update" 2>/dev/null || true; }
finished() { rm -f -- "$WORK/phase" "$WORK/journal" "$WORK/kept" "$WORK"/data.* "$WORK"/box.*; }

# Bring the box to a sane state from whatever phase was reached. Also run after a power cut, by the next « box update ».
# The phase is erased last, once the box is open: cut before that, the next run opens it. When opening fails without a cut,
# the data is in order all the same, so the phase goes too: it would forbid « box up » and install.sh, which are the repair.
recover() {
  local p; p=$(phase)
  unset BOX_BIND
  # Going back moves folders: without its disk there is nothing to move, the box would start empty and the way back be forgotten.
  if [ ! -e "$DATA_DIR/.hearthold-box" ]; then
    warn 'the data of the box is not in %s: is its disk mounted? Nothing was touched. Once it is: sudo box update' "$DATA_DIR"; return 1
  fi
  case "$p" in
    copying) # nothing was changed yet
      step 'Starting the box again, unchanged'
      clean; compose up -d --wait || { warn 'the box did not start again: see box status, box logs'; finished; return 1; }
      finished ;;
    installing|restoring|restored)
      step 'Putting version %s back, with its data' "${FROM:-installed before}"
      if [ "$p" != restored ]; then
        restore || { warn 'could not finish: the box is stopped, nothing is deleted. The copy is in %s/.update and %s. To try again: sudo box update' "$DATA_DIR" "$WORK"; return 1; }
      fi
      clean
      say 'The state that failed is kept in %s/.update/failed-%s and %s/failed-%s (with update.log).' "$DATA_DIR" "$STAMP" "$WORK" "$STAMP"
      if [ -n "${PAPERS:-}" ] && [ -n "${PAPERS_LATER:-}" ] && [ "$PAPERS_LATER" -gt "$PAPERS" ]; then
        warn '%s paper(s) came in during the update: find them in %s/.update/failed-%s/paperless/media and add them again' "$((PAPERS_LATER - PAPERS))" "$DATA_DIR" "$STAMP"
      fi
      say "Once you do not need it: sudo rm -rf '%s/.update' '%s'/failed-*" "$DATA_DIR" "$WORK"
      compose up -d --wait || { finished; warn 'version %s is back but did not start: see box status, box logs, then sudo box up' "${FROM:-}"; return 1; }
      finished
      say 'The box runs as before the update.' ;;
    opening) # everything was checked: go on
      step 'Opening the box'
      compose up -d --wait || { clean; finished; warn 'the update is done but the box did not open: see box status, then sudo box up'; return 1; }
      clean; finished ;;
  esac
}

on_exit() {
  local rc=$? undone=0
  trap '' INT TERM HUP; trap - EXIT; set +e
  if [ -n "$(phase)" ]; then
    [ ! -s "$WORK/update.log" ] || [ "$(phase)" != installing ] || { say '--- end of the installation log'; tail -n 30 "$WORK/update.log" >&2 2>/dev/null; say '---'; }
    # Stopped by a person or a shutdown: the version is not to blame.
    if [ "$(phase)" = installing ] && [ "$rc" != 130 ] && [ "$rc" != 143 ]; then undone=1; printf '%s\n' "$TO" >> "$WORK/auto.refused"; fi
    recover; [ "$undone" = 0 ] || auto_notice; [ "$rc" != 0 ] || rc=1
    t 'ERROR: the update was not done\n' >&2 2>/dev/null
  else rm -rf -- "$WORK/new" "$WORK/download"; fi
  auto_result "$rc"
  exit "$rc"
}

# ---------------------------------------------------------------- new version
# Not reached, or a download cut: no version is to blame and nothing was changed. The nights tell about it after a week only.
OFFLINE=75
offline() { printf 'ERROR: %s\n' "$*" >&2; exit "$OFFLINE"; }
releases() { # releases holding a signed archive; pre-releases only for a box already on one
  local list v
  list=$(curl -sSL --proto '=https' --max-time 30 -w '\n%{http_code}' "https://api.github.com/repos/$REPO/releases?per_page=30") || offline "cannot reach GitHub to look for a new release"
  case "${list##*$'\n'}" in
    200) : > "$WORK/auto.online" ;;
    403|429) offline "GitHub limits the requests coming from this connection (often shared with others): try again in an hour" ;;
    *) offline "GitHub does not answer as expected (${list##*$'\n'}): try again later" ;;
  esac
  list=$(printf '%s' "$list" | grep -oE '"browser_download_url": *"[^"]+"' | sed -E 's/.*"([^"]+)"$/\1/') || true
  for v in $(printf '%s\n' "$list" | sed -nE "s#^https://github.com/$REPO/releases/download/v([0-9][0-9A-Za-z.-]*)/hearthold-box-\1\.tar\.gz\$#\1#p"); do
    printf '%s\n' "$list" | grep -qxF "https://github.com/$REPO/releases/download/v$v/hearthold-box-$v.tar.gz.sigstore.json" || continue
    case "$v:$FROM" in *-*:*-*|*-*:) ;; *-*:*) continue ;; esac
    printf '%s\n' "$v"
  done
}
latest() {
  local list v best=""
  list=$(releases) || exit $?
  for v in $list; do if [ -z "$best" ] || newer "$v" "$best"; then best=$v; fi; done
  printf '%s' "$best"
}

# ---------------------------------------------------------------- automatic updates
# Nobody is watching: only with a backup, and a version undone here is never tried again by itself. Each release has its own
# wait, so that releases close to each other do not put everything off; one withdrawn meanwhile is not in the list any more.
auto_pick() { # RELEASES → TO, empty when nothing is due
  local v since now best=""
  now=$(date +%s)
  : > "$WORK/auto.seen.new"
  for v in $1; do
    if [ -n "$FROM" ] && ! newer "$v" "$FROM"; then continue; fi
    since=$(awk -v v="$v" '$1 == v {print $2; exit}' "$WORK/auto.seen" 2>/dev/null) || true
    since=${since:-$now}
    printf '%s %s\n' "$v" "$since" >> "$WORK/auto.seen.new"
    if grep -qxF -- "$v" "$WORK/auto.refused" 2>/dev/null; then say 'Version %s was undone on this box: not tried again by itself. To try: sudo box update' "$v"
    elif [ $((now - since)) -lt $((WAIT_DAYS * 86400)) ]; then say 'Version %s will be installed %s days after %s.' "$v" "$WAIT_DAYS" "$(date -d "@$since" '+%Y-%m-%d')"
    elif [ -z "$best" ] || newer "$v" "$best"; then best=$v; fi
  done
  mv "$WORK/auto.seen.new" "$WORK/auto.seen"
  TO=$best
}
# Cut half-way: once may be a power failure. Twice, this version may be what brings the machine down: not by itself any more.
auto_cut() {
  if [ "$(cat "$WORK/auto.cut" 2>/dev/null)" = "$TO" ]; then printf '%s\n' "$TO" >> "$WORK/auto.refused"
  else printf '%s\n' "$TO" > "$WORK/auto.cut"; fi
}
auto_result() {
  [ "$AUTO" = 1 ] || return 0
  if [ "$1" = "$OFFLINE" ] && [ -n "$(find "$WORK/auto.online" -mtime -7 2>/dev/null)" ]; then return 0; fi
  printf '%s %s\n' "$(date +%s)" "$1" > "$WORK/auto.last" || true
}
auto_notice() { # on the home page, until an update works: nobody reads the logs of the night
  local page="$BOX_DIR/home/index.html"
  [ "$AUTO" = 1 ] && [ -f "$page" ] || return 0
  sed -i -e '/class="notice"/d' -e "s|^<h1>.*|&\n<p class=\"notice\"><b>$(t 'The update to version %s did not work' "$TO")</b>. $(t 'It was undone on %s. The box runs as before. Details: sudo box status' "$(date '+%Y-%m-%d')")</p>|" "$page" || true
}
auto() {
  local u data
  case "$1" in
    on)
      [ -s "$BOX_DIR/backup.env" ] || die 'automatic updates need a backup: sudo box backup setup'
      [ -d /run/systemd/system ] || die 'no systemd here: automatic updates are not possible'
      data=$(setting DATA_DIR)
      # The second service repairs, when the machine starts, an update cut by a power failure: the box may be closed.
      for u in "$UNIT" "$UNIT-repair"; do
        {
          printf '[Unit]\nDescription=Update of the Hearthold box\nWants=network-online.target\nAfter=docker.service network-online.target hearthold-box-backup.service\n'
          printf 'RequiresMountsFor="%s"\n' "${data//%/%%}"
          if [ "$u" != "$UNIT" ]; then printf 'ConditionFileNotEmpty=%s\n' "$WORK/phase"; fi
          printf '[Service]\nType=oneshot\nEnvironment=BOX_DIR=%s\nExecStart=/usr/local/bin/box update --auto\nSuccessExitStatus=75\nTimeoutStopSec=15min\n' "$BOX_DIR"
          if [ "$u" != "$UNIT" ]; then printf '[Install]\nWantedBy=multi-user.target\n'; fi
        } > "$u.service"
      done
      printf '[Unit]\nDescription=Update of the Hearthold box, at night when a release is ready\n[Timer]\nOnCalendar=*-*-* 04:30\nRandomizedDelaySec=30min\n[Install]\nWantedBy=timers.target\n' > "$UNIT.timer"
      chmod 644 "$UNIT.service" "$UNIT-repair.service" "$UNIT.timer"
      rm -f -- "$WORK/auto.last"; : > "$WORK/auto.online"
      systemctl daemon-reload
      if ! systemctl enable "${UNIT##*/}-repair.service" >/dev/null 2>&1 || ! systemctl enable --now "${UNIT##*/}.timer" >/dev/null 2>&1; then die 'could not start the timer (systemctl status %s.timer)' "${UNIT##*/}"; fi
      say 'Automatic updates are on: at night, %s days after the box first sees a release. « box status » tells the result.' "$WAIT_DAYS"
      say 'The box is unavailable for a few minutes then.'
      # shellcheck disable=SC1091
      if has_word "$(. "$BOX_DIR/state.env"; printf '%s' "$APPS")" adguard; then warn 'AdGuard stops too: if your router gives the box as DNS, the home has no Internet during these minutes'; fi ;;
    off)
      systemctl disable --now "${UNIT##*/}.timer" "${UNIT##*/}-repair.service" >/dev/null 2>&1 || true
      rm -f -- "$UNIT.service" "$UNIT-repair.service" "$UNIT.timer" "$WORK/auto.last" "$WORK/auto.online"
      systemctl daemon-reload 2>/dev/null || true
      say 'Automatic updates are off.' ;;
    *) usage >&2; exit 2 ;;
  esac
}

unpack() {
  local cosign f
  rm -rf -- "$WORK/new"; mkdir -p "$WORK/new"
  if [ "$UNSIGNED" = 0 ]; then
    cosign=$(pin "$BOX_DIR/versions.lock" COSIGN)
    bash "$BOX_DIR/lib/verify-bundle.sh" "$ARCHIVE" "$TO" "$cosign" || die 'the signature of the archive is not valid: nothing was changed'
    docker image rm "$cosign" >/dev/null 2>&1 || true   # 200 MB, only used here
  else warn 'signature not checked (--unsigned)'; fi
  tar -xzf "$ARCHIVE" -C "$WORK/new" --strip-components=1 --no-same-owner
  [ "$(cat "$WORK/new/VERSION" 2>/dev/null)" = "$TO" ] || die 'the archive is not version %s: nothing was changed' "$TO"
  for f in install.sh compose.yaml versions.lock box; do [ -s "$WORK/new/$f" ] || die 'the archive has no %s' "$f"; done
}

# compose, as the new version will be: its file and its images, with the settings of the box.
new_compose() {
  ( while read -r name image _; do case "$name" in ''|'#'*) ;; *) export "IMG_$name=$image" ;; esac; done < "$WORK/new/versions.lock"
    docker compose --project-directory "$BOX_DIR" -f "$WORK/new/compose.yaml" --env-file "$BOX_DIR/.env" "$@" )
}

major() { printf '%s' "$1" | sed -E 's/@.*//; s/.*://; s/^([0-9]+).*/\1/'; }
check_databases() { # PostgreSQL does not read the files of another major version
  local name dir a b
  while read -r name dir; do
    a=$(pin "$BOX_DIR/versions.lock" "$name"); b=$(pin "$WORK/new/versions.lock" "$name")
    if [ -z "$a" ] || [ -z "$b" ] || [ ! -d "$DATA_DIR/$dir" ]; then continue; fi
    [ "$(major "$a")" = "$(major "$b")" ] || die 'version %s moves the database of %s from PostgreSQL %s to %s: this command cannot convert it. Nothing was changed' "$TO" "${dir%/db}" "$(major "$a")" "$(major "$b")"
  done <<< $'POSTGRES paperless/db\nIMMICHDB immich/db'
}

free_mb() { df -Pm "$1" | awk 'NR==2 {print $4}'; }
check_room() {
  local copy images=0 image root
  copy=$(( $(copied_size_mb) + 1024 ))
  for image in $(new_compose config --images | sort -u); do docker image inspect "$image" >/dev/null 2>&1 || images=$((images + 1536)); done
  root=$(docker info -f '{{.DockerRootDir}}'); [ -d "$root" ] || root=/
  if [ "$(stat -c %d "$root")" = "$(stat -c %d "$DATA_DIR")" ]; then copy=$((copy + images)); images=0; fi
  [ "$(free_mb "$DATA_DIR")" -ge "$copy" ] || die '%s MB needed in %s, %s free: nothing was changed' "$copy" "$DATA_DIR" "$(free_mb "$DATA_DIR")"
  [ "$images" = 0 ] || [ "$(free_mb "$root")" -ge "$images" ] || die '%s MB needed in %s for the new images, %s free: nothing was changed' "$images" "$root" "$(free_mb "$root")"
}

backup() {
  local rc=0
  if [ -f "$BOX_DIR/lib/backup.sh" ]; then bash "$BOX_DIR/box" backup || rc=$?; else rc=3; fi
  case "$rc" in
    0) say 'backup done' ;;
    3) warn 'no backup was made, for the reason above: only a copy on this machine protects your data during the update' ;;
    *) [ "$SKIP_BACKUP" = 1 ] || die '« box backup » failed (%s): nothing was changed (--skip-backup to go on without it)' "$rc"
       warn '« box backup » failed (%s), going on (--skip-backup)' "$rc" ;;
  esac
}

main() {
  local bad a old_images
  # shellcheck disable=SC1091
  . "$BOX_DIR/state.env"
  FROM=${BOX_VERSION:-}; DATA_DIR=$(setting DATA_DIR)
  if [ -z "$DATA_DIR" ] || [ ! -e "$DATA_DIR/.hearthold-box" ]; then die 'the data of the box is not in « %s »: is its disk mounted?' "$DATA_DIR"; fi

  if [ -n "$ARCHIVE" ]; then
    [ -f "$ARCHIVE" ] || die 'no such file: %s' "$ARCHIVE"
    a=${ARCHIVE##*/}; TO=${a#hearthold-box-}; TO=${TO%.tar.gz}
    [ "$a" = "hearthold-box-$TO.tar.gz" ] || die '--archive: a file named hearthold-box-VERSION.tar.gz is expected'
  elif [ "$AUTO" = 0 ]; then TO=$(latest); fi
  if [ "$AUTO" = 1 ]; then
    [ -s "$BOX_DIR/backup.env" ] || die 'automatic updates need a backup: sudo box backup setup'
    if [ -n "$ARCHIVE" ]; then a=$TO; else a=$(releases); fi
    auto_pick "$a"
    [ -n "$TO" ] || { say 'Nothing to install by itself now (installed: %s).' "${FROM:-unknown}"; return 0; }
  fi
  if [ -z "$TO" ] || { [ -n "$FROM" ] && ! newer "$TO" "$FROM"; }; then say 'The box is up to date (version %s).' "${FROM:-unknown}"; return 0; fi
  say 'Version %s is available (installed: %s).' "$TO" "${FROM:-unknown}"
  say 'What changes: https://github.com/%s/releases/tag/v%s' "$REPO" "$TO"
  [ "$CHECK" = 0 ] || return 0

  bad=$(unhealthy)
  if [ -n "$bad" ]; then
    [ "$FORCE" = 1 ] || die 'not healthy now: %s(see box status, box logs). Repair first, or use --force if the update is the repair' "$bad"
    warn 'not healthy now: %s' "$bad"
  fi
  # Going back renames these folders, which a disk mounted inside would prevent.
  a=$(awk -v d="$(printf '%s' "$DATA_DIR/" | sed 's/ /\\040/g')" 'index($2, d) == 1 {print $2; exit}' /proc/mounts)
  [ -z "$a" ] || die 'a disk is mounted inside the data folder (%s): this command cannot go back safely in that case. Nothing was changed' "$a"

  if [ -z "$ARCHIVE" ]; then
    mkdir -p "$WORK/download"
    ARCHIVE="$WORK/download/hearthold-box-$TO.tar.gz"
    for a in "" .sigstore.json; do
      curl -fsSL --proto '=https' --max-time 300 -o "$ARCHIVE$a" "https://github.com/$REPO/releases/download/v$TO/hearthold-box-$TO.tar.gz$a" || offline "download failed: nothing was changed"
    done
  fi
  unpack
  check_databases
  check_room
  if [ "$YES" = 0 ]; then
    [ -t 0 ] || die 'no terminal to ask: use --yes'
    say 'The box will be unavailable for a few minutes. If something fails, it comes back as it is now.'
    read -r -p "$(t "Update now? [O/n] ")" a || a=n
    case "${a:-o}" in [oOyY]*) ;; *) say 'Nothing was changed.'; return 0 ;; esac
  fi

  step 'Downloading the new images (the box keeps running)'
  for a in 10 20 40 0; do # a registry that limits its traffic stops the download at once; what is there is kept
    new_compose pull -q --policy missing && break
    [ "$a" != 0 ] || offline "download failed: nothing was changed"
    say 'download interrupted, trying again in %s seconds' "$a"; sleep "$a"
  done
  step 'Backup'
  backup

  step 'Copying the data (the box is stopped)'
  PAPERS=$(papers)
  STAMP=$(date -u +%Y%m%d-%H%M%S)
  rm -rf -- "${DATA_DIR:?}/.update/before" "$WORK/before" "$WORK/update.log"
  mkdir -p "$DATA_DIR/.update"; chmod 700 "$DATA_DIR/.update"
  printf '%s=%q\n' DATA_DIR "$DATA_DIR" FROM "$FROM" TO "$TO" STAMP "$STAMP" PAPERS "$PAPERS" > "$WORK/journal"
  set_phase copying
  stop_all
  copy_data
  copy_box
  old_images=$(sed -n 's/^IMG_[A-Z]*=//p' "$BOX_DIR/.env")

  step 'Installing version %s (closed to the network until it is checked)' "$TO"
  set_phase installing
  export BOX_BIND=127.0.0.1
  bash "$WORK/new/install.sh" --yes --install-dir "$BOX_DIR" > "$WORK/update.log" 2>&1 </dev/null || die 'the installation of version %s failed' "$TO"
  step 'Checking'
  check_new || die 'version %s does not work as it should' "$TO"

  set_phase opening
  unset BOX_BIND
  recover || { trap - EXIT; auto_result 1; exit 1; }
  rm -f -- "$WORK/auto.refused" "$WORK/auto.seen" "$WORK/auto.cut"
  for a in $old_images; do grep -qF -- "=$a" "$BOX_DIR/.env" || docker image rm "$a" >/dev/null 2>&1 || true; done
  say ''; say 'The box is up to date: version %s.' "$TO"
  # The installation wrote to its log only: what it warned about must not stay there.
  a=$(grep -aE '(WARNING|ATTENTION ?): ' "$WORK/update.log" | sort -u | head -n 10) || true
  [ -z "$a" ] || { say ''; say 'The installation warned about this:'; say '%s' "$a"; }
}

while [ $# -gt 0 ]; do
  case "$1" in
    auto) AUTO_SET=${2:-help}; [ $# -lt 2 ] || shift ;;
    --auto) AUTO=1 YES=1 ;;    # what the timer runs
    --yes|-y) YES=1 ;; --check) CHECK=1 ;; --force) FORCE=1 ;; --skip-backup) SKIP_BACKUP=1 ;; --unsigned) UNSIGNED=1 ;;
    --archive) ARCHIVE=$(realpath -- "${2:?}"); shift ;;
    -h|--help) usage; exit 0 ;;
    *) say 'unknown option: %s' "$1" >&2; usage >&2; exit 2 ;;
  esac
  shift
done
[ "$UNSIGNED" = 0 ] || [ -n "$ARCHIVE" ] || die '--unsigned goes with --archive'
[ "$(id -u)" = 0 ] || die 'run it as root: sudo box update'
[ -f "$BOX_DIR/versions.lock" ] || [ -n "$(phase)" ] || die 'no box in %s' "$BOX_DIR"

if [ -n "$AUTO_SET" ]; then mkdir -p "$WORK"; chmod 755 "$WORK"; auto "$AUTO_SET"; exit 0; fi

# The installation replaces the scripts of the box, and bash reads a script as it goes: run from a copy.
if [ "$(realpath -- "${BASH_SOURCE[0]}")" != "$(realpath -m -- "$WORK/update.sh")" ]; then
  mkdir -p "$WORK"; chmod 755 "$WORK"
  args=(); [ "$YES" = 0 ] || args+=(--yes); [ "$CHECK" = 0 ] || args+=(--check); [ "$FORCE" = 0 ] || args+=(--force)
  [ "$SKIP_BACKUP" = 0 ] || args+=(--skip-backup); [ -z "$ARCHIVE" ] || args+=(--archive "$ARCHIVE"); [ "$UNSIGNED" = 0 ] || args+=(--unsigned)
  [ "$AUTO" = 0 ] || args+=(--auto)
  exec 9> "$LOCK"
  if [ "$AUTO" = 1 ]; then flock -w 7200 9 || { say 'another command is working on the box: another night'; exit 0; }   # the backup may still run
  elif ! flock -n 9; then { t 'ERROR: '; say 'another command is working on the box (installation, backup or update)'; } >&2; exit 4; fi
  if [ -z "$(phase)" ]; then
    install -m 600 "${BASH_SOURCE[0]}" "$WORK/update.sh"
    for f in i18n.sh fr.sh; do [ ! -f "${BASH_SOURCE[0]%/*}/$f" ] || install -m 600 "${BASH_SOURCE[0]%/*}/$f" "$WORK/$f"; done
  fi
  export BOX_DIR BOX_LOCK_HELD=1
  exec bash "$WORK/update.sh" "${args[@]}"
fi
if [ "${BOX_LOCK_HELD:-}" != 1 ]; then
  exec 9> "$LOCK"
  flock -n 9 || { { t 'ERROR: '; say 'another command is working on the box (installation, backup or update)'; } >&2; exit 4; }
  export BOX_LOCK_HELD=1
fi

if [ -n "$(phase)" ]; then # cut by a power failure or a kill
  # shellcheck disable=SC1091
  . "$WORK/journal"
  say 'The last update (to version %s) was interrupted.' "$TO"
  trap '' INT TERM HUP
  was=$(phase)
  recover || { auto_result 1; exit 1; }
  [ "$was" != installing ] || auto_cut
  auto_result 0
  say 'To update: sudo box update'
  exit 0
fi
trap on_exit EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
trap '' HUP    # a cut SSH session does not stop an update half-way
main
