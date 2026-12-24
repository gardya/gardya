#!/usr/bin/env bash
# End-to-end test of « box update » on a real installation, run by CI on a fresh machine (as root):
#   box/test/e2e-update.sh IMAGE [SCENARIO…]   (a local build of Hearthold, e.g. hearthold:ci; scenarios: refused failed papers cut auto good)
# CI runs one scenario per machine, all at once; they do not depend on each other. « good » purges the box: keep it last.
# The new versions are archives made here from this folder, some of them broken on purpose.
set -euo pipefail
export BOX_MESSAGES=en; systemctl set-environment BOX_MESSAGES=en 2>/dev/null || true   # messages are read here in English, whatever --lang
IMAGE=${1:?Hearthold image to test, e.g. hearthold:ci}
shift; [ $# -gt 0 ] || set -- refused failed papers cut auto good
HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
BOX=/opt/hearthold-box
T=$(mktemp -d)
fail() { echo "FAIL: $*" >&2; [ ! -f "$T/out" ] || grep -vE "^ (Container|Image|Network) " "$T/out" | tail -n 60 >&2; exit 1; }
ok() { echo "ok - $*"; }
compose() { docker compose --project-directory "$BOX" -f "$BOX/compose.yaml" --env-file "$BOX/.env" "$@"; }

# archive VERSION [SHELL LINES run at the end of its install.sh]: an archive as the release workflow makes it, with the local image
archive() {
  local d="hearthold-box-$1"
  mkdir -p "$T/$1"
  "$HERE/scripts/bundle.sh" "$1" "ghcr.io/hearthold-app/hearthold:$1@sha256:$(printf '0%.0s' $(seq 64))" "$T/$1" >/dev/null
  tar -xzf "$T/$1/$d.tar.gz" -C "$T/$1"
  sed -i "s|^HEARTHOLD .*|HEARTHOLD  $IMAGE  # test|" "$T/$1/$d/versions.lock"
  [ -z "${2:-}" ] || printf '%s\n' "$2" >> "$T/$1/$d/install.sh"
  tar -C "$T/$1" -czf "$T/$1/$d.tar.gz" "$d"
  A="$T/$1/$d.tar.gz"
}

"$HERE/install.sh" --yes --lang fr --hearthold-image "$IMAGE" >/dev/null
# shellcheck disable=SC1091
. "$BOX/state.env"
[ -n "$BOX_VERSION" ] || fail "no version in state.env"
IP=$(sed -n 's/^BOX_IP=//p' "$BOX/.env")
CA=(--cacert "$BOX/home/hearthold-box-root.crt")
ADMIN=$(cat "$BOX/secrets/paperless_admin_password"); CALPW=$(cat "$BOX/secrets/radicale_family_password")

# What a family has: a paper, an event and a photo.
printf 'Facture test update\n' > "$T/facture.txt"
curl -fsS "${CA[@]}" -u "admin:$ADMIN" -F "document=@$T/facture.txt" -F title=e2e-update "https://$IP:8443/api/documents/post_document/" >/dev/null
documents() { curl -fsS "${CA[@]}" -u "admin:$ADMIN" "https://$IP:8443/api/documents/?title__icontains=e2e-update" | grep -o '"count":[0-9]*' | cut -d: -f2; }
for _ in $(seq 1 90); do [ "$(documents)" = 1 ] && break; sleep 2; done
[ "$(documents)" = 1 ] || fail "paper not added"
printf 'BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//e2e//EN\r\nBEGIN:VEVENT\r\nUID:e2e@hearthold\r\nDTSTAMP:20270101T080000Z\r\nDTSTART:20270101T090000Z\r\nSUMMARY:Update e2e\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n' > "$T/e.ics"
curl -fsS "${CA[@]}" -o /dev/null -u "famille:$CALPW" -X PUT -H 'Content-Type: text/calendar' --data-binary "@$T/e.ics" "https://$IP:8445/famille/famille/e2e.ics"

IM="https://$IP:8448/api"
IMTOK=$(curl -fsS "${CA[@]}" -H 'Content-Type: application/json' -d "{\"email\":\"famille@hearthold.invalid\",\"password\":\"$(cat "$BOX/secrets/immich_password")\"}" "$IM/auth/login" | sed -n 's/.*"accessToken":"\([^"]*\)".*/\1/p')
printf 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==' | base64 -d > "$T/photo.png"
curl -fsS "${CA[@]}" -o /dev/null -H "Authorization: Bearer $IMTOK" -F "assetData=@$T/photo.png" -F fileCreatedAt=2026-01-02T03:04:05.000Z -F fileModifiedAt=2026-01-02T03:04:05.000Z "$IM/assets"
photo_seen() { # as Hearthold sees it, and its file on the disk
  local seen
  for _ in $(seq 20); do
    seen=$(curl -s "${CA[@]}" -H "x-api-key: $(cat "$BOX/secrets/immich_api_key")" -H 'Content-Type: application/json' -d '{}' "$IM/search/metadata" || true)
    case "$seen" in *'"count":1,'*) find "$DATA_DIR/immich/library" -name '*.png' -exec cmp -s "$T/photo.png" {} \; -print | grep -c . >/dev/null; return ;; esac
    sleep 2
  done
  return 1
}
photo_seen || fail "photo not added"

secrets_sum() { cat "$BOX"/secrets/* "$BOX/hearthold/config/"*.json | sha256sum; }
BEFORE=$(secrets_sum); FIRST=$BOX_VERSION
intact() { # VERSION: the box is open, in that version, with everything the family had
  [ "$(sed -n 's/^BOX_VERSION=//p' "$BOX/state.env")" = "$1" ] || fail "$2: version $(sed -n 's/^BOX_VERSION=//p' "$BOX/state.env") instead of $1"
  curl -fsS "${CA[@]}" -o /dev/null "https://$IP/" || fail "$2: the box is closed"
  [ "$(documents)" = 1 ] || fail "$2: the paper is lost"
  local id; id=$(curl -fsS "${CA[@]}" -u "admin:$ADMIN" "https://$IP:8443/api/documents/?title__icontains=e2e-update" | sed -E 's/.*"results":\[\{"id":([0-9]+).*/\1/')
  curl -fsS "${CA[@]}" -u "admin:$ADMIN" "https://$IP:8443/api/documents/$id/download/?original=true" | cmp -s - "$T/facture.txt" || fail "$2: the file of the paper is lost"
  curl -fsS "${CA[@]}" -u "famille:$CALPW" "https://$IP:8445/famille/famille/e2e.ics" | grep -q 'Update e2e' || fail "$2: the event is lost"
  photo_seen || fail "$2: the photo is lost"
  [ "$(secrets_sum)" = "$BEFORE" ] || fail "$2: secrets or configuration changed"
  [ ! -e "$BOX/.update/phase" ] || fail "$2: an update is still marked under way"
  if [ -e "$BOX/.update/before" ] || [ -e "$DATA_DIR/.update/before" ]; then fail "$2: copy left behind"; fi
  cmp -s "$BOX/box" /usr/local/bin/box || fail "$2: /usr/local/bin/box is not the one of the box"
}
started() { docker ps -q --filter label=com.docker.compose.project=hearthold-box | sort; }

# 1. Archives refused before anything is touched.
scenario_refused() {
IDS=$(started)
archive 90.0.0-alpha.1
box update --yes --archive "$A" >"$T/out" 2>&1 && fail "archive without signature installed"
echo '{}' > "$A.sigstore.json"
box update --yes --archive "$A" >"$T/out" 2>&1 && fail "archive with a false signature installed"
grep -q 'signature of the archive is not valid' "$T/out" || fail "false signature: unexpected message"
mv "$A" "$T/hearthold-box-91.0.0.tar.gz"
box update --yes --unsigned --archive "$T/hearthold-box-91.0.0.tar.gz" >"$T/out" 2>&1 && fail "archive of another version installed"
grep -q 'not version 91.0.0' "$T/out" || fail "archive of another version: unexpected message"
archive 0.1.0
box update --yes --unsigned --archive "$A" >"$T/out" 2>&1 || fail "an older version is an error"
grep -q 'up to date' "$T/out" || fail "an older version is offered"
archive 90.0.0-alpha.2
sed -i 's#postgres:17-alpine#postgres:18-alpine#' "$T/90.0.0-alpha.2/hearthold-box-90.0.0-alpha.2/versions.lock"
tar -C "$T/90.0.0-alpha.2" -czf "$A" hearthold-box-90.0.0-alpha.2
box update --yes --unsigned --archive "$A" >"$T/out" 2>&1 && fail "another major version of PostgreSQL installed"
grep -q 'from PostgreSQL 17 to 18' "$T/out" || fail "PostgreSQL: unexpected message"
( flock -n 9; "$BOX/box" update --check >"$T/out" 2>&1 && exit 1; exit 0 ) 9>/run/hearthold-box.lock || fail "two commands at once"
[ "$(started)" = "$IDS" ] || fail "a refused update touched the containers"
intact "$FIRST" "refused archives"
ok "refused: no signature, false signature, other version, older version, other PostgreSQL, command already running"
}

# 2. The new version « converts » the databases, then fails: images AND data come back.
scenario_failed() {
archive 90.0.0-alpha.3 "compose exec -T paperless-db psql -U paperless -d paperless -c 'ALTER TABLE documents_document RENAME TO converted' </dev/null
compose exec -T immich-db psql -U immich -d immich -c 'DROP SCHEMA public CASCADE' </dev/null
find \"\$DATA_DIR/immich/library\" -name '*.png' -delete
compose exec -T radicale sh -c 'rm -rf /data/collections/*' </dev/null
rm -rf \"\$DATA_DIR/paperless/media/documents/originals\"
mkdir -p \"\$DATA_DIR/wallos/db/new\"; echo x > \"\$INSTALL_DIR/new-file\"; echo x > \"\$INSTALL_DIR/secrets/hearthold_token\"
exit 1"
box update --yes --unsigned --archive "$A" >"$T/out" 2>&1 && fail "a failed installation reported as a success"
grep -q 'ERROR: the installation of version 90.0.0-alpha.3 failed' "$T/out" || fail "a failed installation does not say why"
grep -q 'end of the installation log' "$T/out" || fail "a failed installation does not show its log"
intact "$FIRST" "failed installation"
if [ -e "$BOX/new-file" ] || [ -e "$DATA_DIR/wallos/db/new" ]; then fail "files of the failed version left in place"; fi
[ -d "$(echo "$DATA_DIR"/.update/failed-*)/paperless" ] || fail "the failed state was not set aside"
st=$(box status 2>&1 || true); echo "$st" | grep -q 'An update failed and was undone' || fail "box status does not tell about the failed update"
rm -rf "$DATA_DIR/.update" "$BOX"/.update/failed-*
ok "failed installation: version, databases, files and secrets are back, the failed state is set aside"
}

# 3. The installation succeeds but papers are gone: found by the checks. And a paper dropped meanwhile is not lost in silence.
scenario_papers() {
archive 90.0.0-alpha.4 "compose exec -T paperless-db psql -U paperless -d paperless -c 'TRUNCATE documents_document CASCADE' </dev/null"
box update --yes --unsigned --archive "$A" >"$T/out" 2>&1 && fail "lost papers reported as a success"
grep -q 'Paperless had 1 papers, it now has 0' "$T/out" || fail "lost papers: unexpected message"
intact "$FIRST" "lost papers"
rm -rf "$DATA_DIR/.update" "$BOX"/.update/failed-*
ok "papers lost by the new version: seen by the checks, everything is back"
}

# 4. Power cut during the installation: the box stays closed, says so, and the next command repairs it.
scenario_cut() {
archive 90.0.0-alpha.5 "compose exec -T paperless-db psql -U paperless -d paperless -c 'ALTER TABLE documents_document RENAME TO converted' </dev/null
: > \"\$INSTALL_DIR/state.env\"; : > \"\$INSTALL_DIR/.env\"; touch $T/reached; sleep 900"
setsid box update --yes --unsigned --archive "$A" >"$T/out" 2>&1 & CUT=$!
for _ in $(seq 1 200); do [ -e "$T/reached" ] && break; sleep 3; done
[ -e "$T/reached" ] || fail "the installation to cut did not start"
curl -s "${CA[@]}" -o /dev/null --max-time 10 "https://$IP/" && fail "the box is open to the network during the update"
curl -sk -o /dev/null --max-time 10 --connect-to "::127.0.0.1:" "https://$IP/" || fail "the new version does not answer on the machine itself"
kill -9 -- "-$(ps -o pgid= -p "$CUT" | tr -d ' ')"; wait "$CUT" 2>/dev/null || true
"$HERE/install.sh" --yes >"$T/out" 2>&1 && fail "install.sh runs over an interrupted update"
# The machine starts again without the data disk: nothing is touched, and the way back is still there once it is mounted.
mv "$DATA_DIR" "$DATA_DIR.away"; mkdir "$DATA_DIR"
box update --yes >"$T/out" 2>&1 && fail "the interrupted update is undone without its data"
grep -q 'is its disk mounted' "$T/out" || fail "data disk not mounted: unexpected message"
[ "$(cat "$BOX/.update/phase")" = installing ] || fail "data disk not mounted: the interrupted update is forgotten"
rmdir "$DATA_DIR" || fail "data disk not mounted: something was written in its place"
mv "$DATA_DIR.away" "$DATA_DIR"
box update --yes >"$T/out" 2>&1 || fail "the interrupted update was not undone"
intact "$FIRST" "interrupted update"
rm -rf "$DATA_DIR/.update" "$BOX"/.update/failed-*
ok "interrupted update: closed meanwhile, then undone by the next box update"
}

# Automatic updates: never without a backup, not before three days, never twice a version that was undone.
scenario_auto() {
auto() { box update --auto --unsigned --archive "$A" >"$T/out" 2>&1; }
seen_long_ago() { printf '%s %s\n' "$1" "$(($(date +%s) - 4 * 86400))" > "$BOX/.update/auto.seen"; }
status() { box status >"$T/st" 2>&1 || true; }
box update auto on >"$T/out" 2>&1 && fail "automatic updates without a backup"
grep -q 'need a backup' "$T/out" || fail "automatic updates without a backup: unexpected message"
box backup setup --yes --to /var/tmp/box-backups >"$T/out" 2>&1 || fail "backup setup"
BEFORE=$(secrets_sum)   # with the password of the backups
box update auto on >"$T/out" 2>&1 || fail "automatic updates: on"
systemctl is-active --quiet hearthold-box-update.timer || fail "the timer does not run"
systemctl is-enabled --quiet hearthold-box-update-repair.service || fail "no repair when the machine starts"
systemd-analyze verify /etc/systemd/system/hearthold-box-update*.service /etc/systemd/system/hearthold-box-update.timer >"$T/out" 2>&1 || fail "units refused by systemd"

archive 90.0.0-alpha.7 "exit 1"
IDS=$(started)
auto || fail "a release just out: reported as an error"
grep -q 'alpha.7 will be installed 3 days after' "$T/out" || fail "a release just out: unexpected message"
seen_long_ago 90.0.0-alpha.1; auto || fail "waiting for another version"
grep -q 'alpha.7 will be installed 3 days after' "$T/out" || fail "the wait of another version counted for this one"
[ "$(started)" = "$IDS" ] || fail "the wait touched the containers"
# Something fails before the box is touched: tried again the next night.
seen_long_ago 90.0.0-alpha.7
box update --auto --archive "$A" >"$T/out" 2>&1 && fail "archive without signature installed by itself"
[ ! -e "$BOX/.update/auto.refused" ] || fail "a version never installed is refused for good"
status; grep -q 'the automatic update of .* did not work' "$T/st" || fail "box status does not tell about the failed night"
auto && fail "a failed automatic update reported as a success"
intact "$FIRST" "failed automatic update"
curl -fsS "${CA[@]}" "https://$IP/" > "$T/home"; grep -q 'update to version 90.0.0-alpha.7 did not work' "$T/home" || fail "the home page does not tell about the failed update"
IDS=$(started); auto || fail "a version undone: reported as an error every night"
grep -q 'alpha.7 was undone on this box' "$T/out" || fail "a version undone: unexpected message"
[ "$(started)" = "$IDS" ] || fail "a version undone is tried again by itself"

# GitHub out of reach, or limiting the requests: nothing to blame on a version, and told only after a week.
rm -f "$BOX/.update/auto.last"; : > "$BOX/.update/auto.online"
rc=0; https_proxy=http://127.0.0.1:1 box update --auto >"$T/out" 2>&1 || rc=$?
[ "$rc" = 75 ] || fail "GitHub out of reach: code $rc instead of 75"
status; grep -q WARNING "$T/st" && fail "one night without GitHub is told as a failure"
mkdir -p "$T/limited"; printf '#!/bin/sh\nprintf "{}\\n403"\n' > "$T/limited/curl"; chmod +x "$T/limited/curl"
rc=0; PATH="$T/limited:$PATH" box update --auto >"$T/out" 2>&1 || rc=$?
[ "$rc" = 75 ] || fail "GitHub limits the requests: code $rc instead of 75"
grep -q 'try again in an hour' "$T/out" || fail "GitHub limits the requests: unexpected message"
touch -d '8 days ago' "$BOX/.update/auto.online"
https_proxy=http://127.0.0.1:1 box update --auto >"$T/out" 2>&1 && fail "GitHub out of reach: reported as a success"
status; grep -q 'for more than a week' "$T/st" || fail "box status does not tell that GitHub is out of reach for long"

# Cut during the installation, then the machine starts: repaired without anybody. The second time, the version is left aside.
archive 90.0.0-alpha.8 "compose exec -T paperless-db psql -U paperless -d paperless -c 'ALTER TABLE documents_document RENAME TO converted' </dev/null
kill -9 \$PPID; exit 1"
for n in 1 2; do
  seen_long_ago 90.0.0-alpha.8; auto && fail "cut $n: reported as a success"
  [ "$(cat "$BOX/.update/phase")" = installing ] || fail "cut $n: the installation was not cut"
  systemctl start hearthold-box-update-repair.service || { journalctl -u hearthold-box-update-repair -n 40 --no-pager >&2; fail "cut $n: the repair at start failed"; }
  intact "$FIRST" "cut $n, repaired at start"
  if grep -qx 90.0.0-alpha.8 "$BOX/.update/auto.refused"; then refused=1; else refused=0; fi
  [ "$refused" = $((n - 1)) ] || fail "cut $n: version left aside: $refused"
  rm -rf "$DATA_DIR/.update" "$BOX"/.update/failed-*
done

archive 90.0.0-alpha.9; seen_long_ago 90.0.0-alpha.9
auto || fail "automatic update"
intact 90.0.0-alpha.9 "automatic update"
curl -fsS "${CA[@]}" "https://$IP/" > "$T/home"; grep -q 'class="notice"' "$T/home" && fail "the home page still tells about the failed update"
systemctl is-active --quiet hearthold-box-update.timer || fail "the update stopped the timer"
status; grep -q 'Automatic updates: on, last check' "$T/st" || fail "box status does not tell about automatic updates"
box update auto off >/dev/null
for u in update.timer update.service update-repair.service; do [ ! -e "/etc/systemd/system/hearthold-box-$u" ] || fail "automatic updates off: $u is still there"; done
rm -rf "$DATA_DIR/.update" "$BOX"/.update/failed-*
ok "automatic updates: backup required, three days, a version undone only once, repair at start, a version cut twice left aside, then a good one"
}

# 5. A good version.
scenario_good() {
archive 90.0.0-alpha.6 "warn 'e2e: to be shown'"
# In the language of the box (French here), up to its last words: a message that stops the script shows in no other test.
env -u BOX_MESSAGES box update --yes --unsigned --archive "$A" >"$T/out" 2>&1 || fail "update"
intact 90.0.0-alpha.6 "update"
grep -q 'La box est à jour : version 90.0.0-alpha.6' "$T/out" || fail "the update does not say that it is done"
grep -qF "ATTENTION : e2e: to be shown" "$T/out" || fail "the warnings of the installation stay hidden"
[ ! -e "$DATA_DIR/.update" ] || fail "a successful update leaves files in the data folder"
st=$(box status 2>&1 || true); echo "$st" | grep -q '^paperless .*healthy' || fail "box status after the update"
"$HERE/../box/box" status >/dev/null 2>&1 || fail "box status"
ok "update: new version, same data, same secrets, open again"

# Cut at the very end, before the box is open to the network again: after a success, then after a way back.
printf '%s=%q\n' DATA_DIR "$DATA_DIR" FROM "$FIRST" TO 90.0.0-alpha.6 STAMP cut PAPERS 1 > "$BOX/.update/journal"
BOX_BIND=127.0.0.1 compose up -d --wait >"$T/out" 2>&1
echo opening > "$BOX/.update/phase"
curl -s "${CA[@]}" -o /dev/null --max-time 10 "https://$IP/" && fail "the box should be closed here"
st=$(box status 2>&1 || true); echo "$st" | grep -q 'an update is under way, or was interrupted' || fail "box status does not tell about the interrupted update"
box update --yes >"$T/out" 2>&1 || fail "cut while opening: not repaired"
intact 90.0.0-alpha.6 "cut while opening"
compose down >"$T/out" 2>&1
echo restored > "$BOX/.update/phase"
printf '%s=%q\n' DATA_DIR "$DATA_DIR" FROM "$FIRST" TO 90.0.0-alpha.6 STAMP cut PAPERS 1 > "$BOX/.update/journal"
box update --yes >"$T/out" 2>&1 || fail "cut after the way back: not repaired"
intact 90.0.0-alpha.6 "cut after the way back"
ok "cut just before the box opens: the next box update opens it"

# 6. Purge removes the copies too (they hold secrets).
mkdir -p "$DATA_DIR/.update/failed-x" "$BOX/.update/failed-x"
echo supprimer | box uninstall --purge >/dev/null
if [ -e "$DATA_DIR/.update" ] || [ -e "$BOX" ]; then fail "purge leaves the copies of an update"; fi
ok "purge removes what updates left"
}

for s in "$@"; do "scenario_$s"; done
rm -rf "$T"
echo "all good"
