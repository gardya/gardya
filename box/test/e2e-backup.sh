#!/usr/bin/env bash
# End-to-end test of « box backup » and « box restore » on a real installation, run by CI on a fresh machine (as root):
#   box/test/e2e-backup.sh IMAGE      (a local build of Hearthold, e.g. hearthold:ci)
# Back up, purge everything, install again, restore: what the family had must be there, with the same passwords.
set -euo pipefail
export BOX_MESSAGES=en; systemctl set-environment BOX_MESSAGES=en 2>/dev/null || true   # messages are read here in English, whatever --lang
IMAGE=${1:?Hearthold image to test, e.g. hearthold:ci}
HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
BOX=/opt/hearthold-box
DISK=/mnt/e2e-disk
REPO="$DISK/hearthold backups"   # a space in the name, on purpose
T=$(mktemp -d)
compose() { docker compose --project-directory "$BOX" -f "$BOX/compose.yaml" --env-file "$BOX/.env" "$@"; }
fail() { echo "FAIL: $*" >&2; [ ! -f "$T/out" ] || grep -v 'Password of the backups' "$T/out" | tail -n 40 >&2; exit 1; }
ok() { echo "ok - $*"; }
install_box() { "$HERE/install.sh" --yes --lang fr --apps radicale,actual,wallos,vaultwarden,immich,adguard --hearthold-image "$IMAGE" >"$T/out" 2>&1 || fail "installation"; }
code_of() { local rc=0; "$@" >"$T/out" 2>&1 || rc=$?; echo "$rc"; }

install_box
# shellcheck disable=SC1091
. "$BOX/state.env"
IP=$(sed -n 's/^BOX_IP=//p' "$BOX/.env")
cp "$BOX/home/hearthold-box-root.crt" "$T/ca.crt"; CA=(--cacert "$T/ca.crt")   # what the phones of the family trust
mkdir "$T/secrets"; cp "$BOX"/secrets/* "$T/secrets/"
secret() { cat "$T/secrets/$1"; }
ADMIN=$(secret paperless_admin_password); CALPW=$(secret radicale_family_password)

add_paper() { printf '%s\n' "$2" > "$T/$1.txt"; curl -fsS "${CA[@]}" -u "admin:$ADMIN" -F "document=@$T/$1.txt" -F "title=$1" "https://$IP:8443/api/documents/post_document/" >/dev/null; }
papers() { curl -fsS "${CA[@]}" -u "admin:$ADMIN" "https://$IP:8443/api/documents/?title__icontains=$1" | grep -o '"count":[0-9]*' | cut -d: -f2; }
wait_paper() { for _ in $(seq 1 90); do [ "$(papers "$1")" = 1 ] && return 0; sleep 2; done; fail "paper $1 not added"; }
event() { printf 'BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//e2e//EN\r\nBEGIN:VEVENT\r\nUID:%s@hearthold\r\nDTSTAMP:20270101T080000Z\r\nDTSTART:20270101T090000Z\r\nSUMMARY:%s\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n' "$1" "$1" > "$T/$1.ics"
  curl -fsS "${CA[@]}" -o /dev/null -u "famille:$CALPW" -X PUT -H 'Content-Type: text/calendar' --data-binary "@$T/$1.ics" "https://$IP:8445/famille/famille/$1.ics"; }

add_paper e2e-kept 'Facture gardee'; wait_paper e2e-kept
event kept
IM="https://$IP:8448/api"
photo_login() { curl -fsS "${CA[@]}" -H 'Content-Type: application/json' -d "{\"email\":\"famille@hearthold.invalid\",\"password\":\"$(secret immich_password)\"}" "$IM/auth/login" | sed -n 's/.*"accessToken":"\([^"]*\)".*/\1/p'; }
printf 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==' | base64 -d > "$T/photo.png"
PHOTO=$(curl -fsS "${CA[@]}" -H "Authorization: Bearer $(photo_login)" -F "assetData=@$T/photo.png" -F fileCreatedAt=2026-01-02T03:04:05.000Z -F fileModifiedAt=2026-01-02T03:04:05.000Z "$IM/assets" | sed -E 's/.*"id":"([^"]+)".*/\1/')
[ -n "$PHOTO" ] || fail "photo not added"
# Passwords: an address invited, which only the database of Vaultwarden knows.
signup() { curl -s "${CA[@]}" -o /dev/null -w '%{http_code}' -H 'Content-Type: application/json' -d "{\"email\":\"$1\",\"name\":\"e2e\"}" "https://$IP:8449/identity/accounts/register/send-verification-email"; }
box invite lea@example.org >/dev/null || fail "box invite"
sha256sum "$DATA_DIR"/vaultwarden/rsa_key* > "$T/rsa"

# Ad blocking: a rule added by the family.
AGPW=$(secret adguard_password)
adguard() { curl -fsS "${CA[@]}" -u "famille:$AGPW" -H 'Content-Type: application/json' "$@"; }
adguard -o /dev/null -d '{"rules":["||kept.example^"]}' "https://$IP:8450/control/filtering/set_rules" || fail "rule of AdGuard"

intact() { # the box holds what was backed up, opened with the first passwords and the first certificate
  local id
  [ "$(papers e2e-kept)" = 1 ] || fail "$1: the paper is lost"
  id=$(curl -fsS "${CA[@]}" -u "admin:$ADMIN" "https://$IP:8443/api/documents/?title__icontains=e2e-kept" | sed -E 's/.*"results":\[\{"id":([0-9]+).*/\1/')
  curl -fsS "${CA[@]}" -u "admin:$ADMIN" "https://$IP:8443/api/documents/$id/download/?original=true" | cmp -s - "$T/e2e-kept.txt" || fail "$1: the file of the paper is lost"
  curl -fsS "${CA[@]}" -u "famille:$CALPW" "https://$IP:8445/famille/famille/kept.ics" | grep -q 'SUMMARY:kept' || fail "$1: the event is lost"
  curl -fsS "${CA[@]}" -H 'Content-Type: application/json' -d "{\"loginMethod\":\"password\",\"password\":\"$(secret actual_password)\"}" "https://$IP:8446/account/login" | grep -q '"token"' || fail "$1: the budget refuses its password"
  case "$(curl -s "${CA[@]}" -o /dev/null -w '%{http_code}' --data-urlencode username=famille --data-urlencode "password=$(secret wallos_password)" "https://$IP:8447/login.php")" in 302) ;; *) fail "$1: Wallos refuses the household account" ;; esac
  curl -fsS "${CA[@]}" -H "Authorization: Bearer $(photo_login)" "$IM/assets/$PHOTO/original" | cmp -s - "$T/photo.png" || fail "$1: the photo is lost"
  curl -fsS "${CA[@]}" -o /dev/null -H "x-api-key: $(secret immich_api_key)" -H 'Content-Type: application/json' -d '{}' "$IM/search/metadata" || fail "$1: Hearthold's key is refused by Immich"
  [ "$(signup lea@example.org)" = 200 ] || fail "$1: Vaultwarden forgot the invited address"
  [ "$(signup intrus@example.org)" = 400 ] || fail "$1: Vaultwarden is open to everybody"
  adguard "https://$IP:8450/control/filtering/status" | grep -qF '||kept.example^' || fail "$1: AdGuard lost its account or its rule"
  sha256sum --quiet -c "$T/rsa" || fail "$1: the keys of Vaultwarden changed"
  # Hearthold reads the papers: its token and its Paperless account went together.
  curl -fsS "${CA[@]}" -H "Authorization: Bearer $(secret hearthold_token)" -H 'Content-Type: application/json' \
    -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"privacy_rules","arguments":{}}}' "https://$IP:8444/mcp" | grep -q Facture || fail "$1: Hearthold does not answer"
  if [ -e "$DATA_DIR/.backup" ] || [ -e "$DATA_DIR/.restore" ]; then fail "$1: exports left in the data folder"; fi
}

# 1. Nothing configured, then a destination.
[ "$(code_of box backup)" = 3 ] || fail "without configuration, box backup must answer 3"
box status 2>&1 | cat > "$T/st"; grep -q 'no backup configured' "$T/st" || fail "box status does not say that nothing is backed up"
[ "$(code_of box backup setup --yes --to "$DATA_DIR/backups")" = 1 ] || fail "backups accepted inside the data folder"
[ "$(code_of box backup setup --yes --to "$DISK/hearthold")" = 1 ] || fail "backups accepted on a disk that is not there"
mkdir -p "$DISK/other"; echo x > "$DISK/other/x"
[ "$(code_of box backup setup --yes --to "$DISK/other")" = 1 ] || fail "backups accepted among other files"
echo "rights of the folders of this machine:"; getfacl -p "$BOX" "$BOX/secrets" "$DATA_DIR" 2>/dev/null || true
if command -v setfacl >/dev/null; then setfacl -d -m u::rwx,g::rwx,o::rwx "$BOX/secrets" "$DATA_DIR"; fi   # inherited rights, which win over umask
box backup setup --yes --to "$REPO" >"$T/out" 2>&1 || fail "box backup setup"
grep -q 'WRITE IT DOWN' "$T/out" || fail "setup does not insist on the password"
cp "$BOX/secrets/backup_password" "$T/password"
[ "$(stat -c %a "$BOX/secrets/backup_password")" = 600 ] || fail "password of the backups in mode $(stat -c %a "$BOX/secrets/backup_password"), not 600"
systemctl is-active -q hearthold-box-backup.timer || fail "the nightly backup is not started"
ok "setup: refuses bad folders, asks to write the password down, starts the nightly backup"

# 2. A backup, by the unit that runs every night; the box keeps running.
IDS=$(docker ps -q --filter label=com.docker.compose.project=hearthold-box | sort)
systemctl start hearthold-box-backup.service || { journalctl -u hearthold-box-backup.service --no-pager | tail -n 40 >&2; fail "the nightly backup"; }
[ "$(docker ps -q --filter label=com.docker.compose.project=hearthold-box | sort)" = "$IDS" ] || fail "the backup restarted the box"
box status 2>&1 | cat > "$T/st"; grep -q 'Last backup: 20' "$T/st" || fail "box status does not show the last backup"
grep -rqF 'Facture gardee' "$REPO" && fail "the backup is not encrypted"
[ "$( ( flock -n 9; code_of env -u BOX_LOCK_HELD box backup ) 9>/run/hearthold-box.lock)" = 4 ] || fail "two commands at once: 4 expected"
[ "$( ( flock -n 9; code_of env BOX_LOCK_HELD=1 bash "$BOX/box" backup ) 9>/run/hearthold-box.lock)" = 0 ] || fail "box update, which holds the lock, cannot back up"
intact "after a backup"
# A power cut during « restic check » leaves a lock in the repository. One is caught while it exists, then put back.
mkdir "$T/lock"
restic_test() { docker run --rm --hostname hearthold-box -e RESTIC_PASSWORD_FILE=/pw -e RESTIC_REPOSITORY=/repo -v "$T/password:/pw:ro" -v "$REPO:/repo" "$(awk '$1 == "RESTIC" {print $2}' "$BOX/versions.lock")" "$@"; }
restic_test ls latest > "$T/ls" 2>/dev/null || fail "cannot list the backup"
grep -q 'adguard/conf/AdGuardHome.yaml' "$T/ls" || fail "the settings of AdGuard are not in the backup"
grep -qE 'adguard/work/data/(querylog|stats|sessions)' "$T/ls" && fail "the backup holds who asked for which site"
for _ in $(seq 1 10); do
  restic_test check --read-data >/dev/null 2>&1 & CHECK=$!
  # Not a lock still being written (« …-tmp-… »): restic ignores it. It may also vanish during the copy.
  while kill -0 "$CHECK" 2>/dev/null; do
    find "$REPO/locks" -type f ! -name '*-tmp-*' -exec cp -t "$T/lock" {} + 2>/dev/null || true
    [ -z "$(ls -A "$T/lock")" ] || break
  done
  wait "$CHECK" || true
  [ -z "$(ls -A "$T/lock")" ] || break
done
cp "$T"/lock/* "$REPO/locks/" || fail "no lock caught: this test proves nothing"
restic_test forget --tag none --keep-last 1 >/dev/null 2>&1 && fail "the lock put back does not block restic: this test proves nothing"
box backup >"$T/out" 2>&1 || fail "a lock left by a cut blocks the backups"
ok "backup: encrypted, without stopping the box, one command at a time"

# 3. The disk is unplugged: a failure, and nothing written in its place.
mv "$REPO" "$DISK/unplugged"
[ "$(code_of box backup)" = 1 ] || fail "backup without its disk: 1 expected"
[ ! -e "$REPO/config" ] || fail "a new empty repository was made in place of the unplugged disk"
rmdir "$REPO" 2>/dev/null || true; mv "$DISK/unplugged" "$REPO"
ok "unplugged disk: the backup fails, nothing is made in its place"
# The disk of the data itself is not there: no empty backup, no restoration on the system disk.
SNAPS=$(find "$REPO/snapshots" -type f | wc -l)
mv "$DATA_DIR" "$DATA_DIR.away"; mkdir "$DATA_DIR"
[ "$(code_of box backup)" = 1 ] || fail "backup without the data disk: 1 expected"
[ "$(code_of box restore --yes)" = 1 ] || fail "restored without the data disk"
grep -q 'is its disk mounted' "$T/out" || fail "data disk not mounted: unexpected message"
rmdir "$DATA_DIR" || fail "data disk not mounted: something was written in its place"
mv "$DATA_DIR.away" "$DATA_DIR"
[ "$(find "$REPO/snapshots" -type f | wc -l)" = "$SNAPS" ] || fail "data disk not mounted: the backups changed"
ok "data disk not mounted: nothing is backed up, restored or removed"

# A wrong password for another folder does not break the backups in place.
mkdir "$DISK/second"; docker run --rm -e RESTIC_PASSWORD=other -e RESTIC_REPOSITORY=/repo -v "$DISK/second:/repo" "$(awk '$1 == "RESTIC" {print $2}' "$BOX/versions.lock")" init >/dev/null
[ "$(code_of box backup setup --yes --to "$DISK/second")" = 1 ] || fail "a folder with another password is accepted"
cmp -s "$BOX/secrets/backup_password" "$T/password" || fail "a refused setup changed the password"
[ ! -e "$BOX/secrets/backup_password.new" ] || fail "a refused setup leaves a password behind"
# Uninstalled then installed again, data kept: the nightly backup comes back.
box uninstall >"$T/out" 2>&1 || fail "uninstall"
systemctl is-active -q hearthold-box-backup.timer && fail "uninstall leaves the nightly backup"
install_box
systemctl is-active -q hearthold-box-backup.timer || fail "installing again does not bring the nightly backup back"
# A paper still waiting to be read when the backup is made: it comes in after the restoration, which is not a failure.
docker stop hearthold-box-paperless-1 >/dev/null
echo 'Papier en attente' > "$DATA_DIR/paperless/consume/e2e-waiting.txt"; chmod 666 "$DATA_DIR/paperless/consume/e2e-waiting.txt"
box devices add --json </dev/null >/dev/null 2>&1 || fail "box devices add"
[ -e "$DATA_DIR/hearthold/home/devices" ] || fail "no list of phones: the check after the restoration would prove nothing"
box backup >"$T/out" 2>&1 || fail "backup with a paper waiting"
box up >"$T/out" 2>&1; wait_paper e2e-waiting
ok "refused setup without effect, nightly backup back after a new installation"

# 4. On a running box: what was added since is set aside, not deleted. A backup of a newer box is refused.
add_paper e2e-later 'Ajoute apres'; wait_paper e2e-later
event later
[ "$(code_of box restore </dev/null)" = 1 ] || fail "restored without asking"
mkdir "$DATA_DIR/immich/library/e2e-mount"; mount -t tmpfs none "$DATA_DIR/immich/library/e2e-mount"
[ "$(code_of box restore --yes)" = 1 ] || fail "restored over a disk mounted inside the data"
grep -q 'Nothing was changed' "$T/out" || fail "mounted disk: unexpected message"
umount "$DATA_DIR/immich/library/e2e-mount"; rmdir "$DATA_DIR/immich/library/e2e-mount"
box restore --yes >"$T/out" 2>&1 || fail "box restore"
[ ! -e "$DATA_DIR/hearthold/home/devices" ] || fail "restore: phones connected before the restoration are let in again"
intact "restore on a running box"
wait_paper e2e-waiting
[ "$(papers e2e-later)" = 0 ] || fail "restore: a paper added after the backup is still there"
curl -s "${CA[@]}" -o /dev/null -w '%{http_code}' -u "famille:$CALPW" "https://$IP:8445/famille/famille/later.ics" | grep -qx 404 || fail "restore: an event added after the backup is still there"
[ "$(stat -c %a "$DATA_DIR"/.replaced-*)" = 700 ] || fail "restore: what was set aside is not private"
grep -rqF 'Ajoute apres' "$DATA_DIR"/.replaced-*/paperless/media || fail "restore: what the box held was not set aside"
rm -rf "$DATA_DIR"/.replaced-*
add_paper e2e-after 'Apres restauration'; wait_paper e2e-after
ok "restore on a running box: back to the backup, the rest set aside, papers can be added again"

# 5. The machine is lost: another installation, with other passwords, takes the backup with its password only.
echo supprimer | box uninstall --purge >"$T/out" 2>&1 || fail "purge"
[ ! -e /etc/systemd/system/hearthold-box-backup.timer ] || fail "purge leaves the nightly backup"
[ -f "$REPO/config" ] || fail "purge deleted the backups"
install_box
cmp -s "$BOX/secrets/paperless_admin_password" "$T/secrets/paperless_admin_password" && fail "the new box has the old secrets: this test proves nothing"
[ "$(curl -sk -o /dev/null -w '%{http_code}' -H 'Content-Type: application/json' -d '{"email":"lea@example.org","name":"e2e"}' "https://$IP:8449/identity/accounts/register/send-verification-email")" = 400 ] || fail "the new box knows the invited address: this test proves nothing"
echo wrong > "$T/wrong"
[ "$(code_of box backup setup --yes --to "$REPO" --password-file "$T/wrong")" = 1 ] || fail "a wrong password is accepted"
box backup setup --yes --to "$REPO" --password-file "$T/password" >"$T/out" 2>&1 || fail "setup on existing backups"
box backup list >"$T/out" 2>&1 || fail "box backup list"
box restore --yes >"$T/out" 2>&1 || fail "box restore on a new box"
intact "restore on a new box"
[ "$(papers e2e-after)" = 0 ] || fail "restore on a new box: unexpected paper"
"$HERE/install.sh" --yes --hearthold-image "$IMAGE" >"$T/out" 2>&1 || fail "install.sh after a restoration"
intact "install.sh after a restoration"
box backup >"$T/out" 2>&1 || fail "backup after a restoration"
ok "a new box restored with the password alone: papers, photos, calendar, budget, subscriptions, Vaultwarden, passwords and certificate"

# 6. Backup of a smaller box, at another address, restored on a machine that has the photos too.
echo supprimer | box uninstall --purge >/dev/null
"$HERE/install.sh" --yes --lang fr --apps radicale,actual,wallos --hearthold-image "$IMAGE" >"$T/out" 2>&1 || fail "installation without photos"
cp "$BOX/secrets/wallos_password" "$T/old_wallos"
rm -f "$BOX/backup.noted"
CFG="$BOX/hearthold/config/hearthold.json"
sed -i "s#https://$IP#https://203.0.113.99#g" "$BOX"/hearthold/*.json "$CFG"
sed -i 's#https://203.0.113.99:8447#https://subs.example.org#' "$CFG"   # changed by hand
box backup setup --yes --to "$DISK/small" >"$T/out" 2>&1 || fail "setup of the smaller box"
cp "$BOX/secrets/backup_password" "$T/password"
box backup >"$T/out" 2>&1 || fail "backup of the smaller box"
echo supprimer | box uninstall --purge >/dev/null
install_box
cp "$BOX/secrets/immich_password" "$T/secrets/immich_password"
cmp -s "$BOX/secrets/wallos_password" "$T/old_wallos" && fail "the new box has the old secrets: this test proves nothing"
# As somebody whose box died: one command, a folder, the password copied from paper, a confirmation.
{ sleep 3; printf '%s\n' "$DISK/small" "$(tr '[:lower:]-' '[:upper:] ' < "$T/password")" restaurer; sleep 5; } \
  | BOX_DISK_TYPES=loop script -qec 'box restore' /dev/null >"$T/out" 2>&1 || fail "box restore alone on a new box"
grep -qE 'Backup of 20[0-9-]+ [0-9:]+, 0 papers' "$T/out" || fail "the backup is not described before the question"
[ ! -e "$BOX/backup.waiting" ] || fail "the nightly backup does not start again after a restoration"
systemctl is-enabled -q hearthold-box-backup.timer || fail "no nightly backup after a restoration"
box status 2>&1 | grep -q 'written down outside' && fail "the password just typed is still asked for"
cp "$BOX/home/hearthold-box-root.crt" "$T/ca.crt"
[ -n "$(photo_login)" ] || fail "Immich, not in the backup, no longer accepts its password"
cmp -s "$BOX/secrets/wallos_password" "$T/old_wallos" || fail "the password of Wallos did not come back"
grep -q '203.0.113.99' "$CFG" && fail "Hearthold gives links to the former machine"
grep -q "https://$IP:8443" "$CFG" || fail "Hearthold does not give the address of this machine"
grep -q 'https://subs.example.org' "$CFG" || fail "an address changed by hand is lost"
grep -q '"immich"' "$CFG" || fail "Hearthold does not know the photos of this box"
ok "smaller box at another address: links follow the machine, the photos of the new one still open"

echo supprimer | box uninstall --purge >/dev/null
rm -rf "$T" "$DISK"
echo "all good"
