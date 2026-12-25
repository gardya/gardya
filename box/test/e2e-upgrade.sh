#!/usr/bin/env bash
# End-to-end test of the upgrade of a box installed from a published release, run by CI on a fresh machine (as root):
#   box/test/e2e-upgrade.sh VERSION IMAGE      (VERSION: a published release, e.g. 0.8.0-alpha.1; IMAGE: a local build of Hearthold)
# What a family does by hand to leave a version without « box update »: run the install.sh of the new one over the box.
set -euo pipefail
export BOX_MESSAGES=en; systemctl set-environment BOX_MESSAGES=en 2>/dev/null || true   # messages are read here in English, whatever --lang
OLD=${1:?published version, e.g. 0.8.0-alpha.1}; IMAGE=${2:?Hearthold image to test, e.g. hearthold:ci}
HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
BOX=/opt/hearthold-box
T=$(mktemp -d)
fail() { echo "FAIL: $*" >&2; [ ! -f "$T/out" ] || grep -vE '^ (Container|Image|Network) ' "$T/out" | tail -n 60 >&2; exit 1; }
ok() { echo "ok - $*"; }

# The archive as published, checked as « box update » does.
A="hearthold-box-$OLD.tar.gz"
for f in "$A" "$A.sigstore.json"; do curl -fsSL --retry 3 -o "$T/$f" "https://github.com/hearthold-app/hearthold/releases/download/v$OLD/$f"; done
"$HERE/lib/verify-bundle.sh" "$T/$A" "$OLD" "$(awk '$1 == "COSIGN" {print $2}' "$HERE/versions.lock")" >"$T/out" 2>&1 || fail "signature of the published archive"
"$HERE/lib/verify-bundle.sh" "$T/$A" 99.0.0 "$(awk '$1 == "COSIGN" {print $2}' "$HERE/versions.lock")" >"$T/out" 2>&1 && fail "the archive passes for another version"
ok "published archive $OLD: signature valid for this version only"
tar -xzf "$T/$A" -C "$T"
for _ in 1 2 3; do "$T/hearthold-box-$OLD/install.sh" --yes --lang fr >"$T/out" 2>&1 && break; sleep 20; done   # it does not try a download again by itself
[ -x /usr/local/bin/box ] || fail "installation of $OLD"
# shellcheck disable=SC1091
. "$BOX/state.env"
IP=$(sed -n 's/^BOX_IP=//p' "$BOX/.env")
cp "$BOX/home/hearthold-box-root.crt" "$T/root.crt"; CA=(--cacert "$T/root.crt")   # the one installed on the phones
OLD_APPS=$(sed -n 's/^COMPOSE_PROFILES=//p' "$BOX/.env")
cp -a "$BOX/secrets" "$T/secrets"

ADMIN=$(cat "$BOX/secrets/paperless_admin_password"); CALPW=$(cat "$BOX/secrets/radicale_family_password")
printf 'Facture test upgrade\n' > "$T/facture.txt"
curl -fsS "${CA[@]}" -u "admin:$ADMIN" -F "document=@$T/facture.txt" -F title=e2e-upgrade "https://$IP:8443/api/documents/post_document/" >/dev/null
documents() { curl -fsS "${CA[@]}" -u "admin:$ADMIN" "https://$IP:8443/api/documents/?title__icontains=e2e-upgrade" | grep -o '"count":[0-9]*' | cut -d: -f2; }
for _ in $(seq 1 90); do [ "$(documents)" = 1 ] && break; sleep 2; done
[ "$(documents)" = 1 ] || fail "paper not added"
DAY=$(date -u -d tomorrow +%Y%m%d)
printf 'BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//e2e//EN\r\nBEGIN:VEVENT\r\nUID:e2e@hearthold\r\nDTSTAMP:%sT080000Z\r\nDTSTART:%sT090000Z\r\nDTEND:%sT100000Z\r\nSUMMARY:Upgrade e2e\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n' "$DAY" "$DAY" "$DAY" > "$T/e.ics"
curl -fsS "${CA[@]}" -o /dev/null -u "famille:$CALPW" -X PUT -H 'Content-Type: text/calendar' --data-binary "@$T/e.ics" "https://$IP:8445/famille/famille/e2e.ics"
# A phone connected before (« box devices » came with 0.12).
JAR="$T/jar"; phone() { curl -s "${CA[@]}" -b "$JAR" -c "$JAR" -H "Origin: https://$IP:8444" -H 'Content-Type: application/json' "$@"; }
CODE=$(box devices add --json 2>/dev/null </dev/null | sed -n 's/.*"code":"\([^"]*\)".*/\1/p') || CODE=""
[ -n "$CODE" ] || fail "box devices add gives no code in $OLD"
phone -f -o /dev/null -d "{\"code\":\"$CODE\"}" "https://$IP:8444/home/pair" || fail "a phone cannot be connected to $OLD"
phone -f -o /dev/null "https://$IP:8444/home/data" || fail "the phone connected to $OLD sees nothing"
grep -q '"notifications"' "$BOX/hearthold/config/hearthold.json" && HAD=1 || HAD=0
ok "box $OLD in use"

"$HERE/install.sh" --yes --hearthold-image "$IMAGE" >"$T/out" 2>&1 || fail "installation over $OLD"
curl -fsS "${CA[@]}" -o /dev/null "https://$IP/" || fail "the box does not answer, or its certificate changed"
[ "$(documents)" = 1 ] || fail "the paper is lost"
curl -fsS "${CA[@]}" -u "famille:$CALPW" "https://$IP:8445/famille/famille/e2e.ics" | grep -q 'Upgrade e2e' || fail "the event is lost"
code=$(curl -s "${CA[@]}" -o /dev/null -w '%{http_code}' --data-urlencode "username=famille" --data-urlencode "password=$(cat "$T/secrets/wallos_password")" "https://$IP:8447/login.php")
[ "$code" = 302 ] || fail "Wallos refuses the household account ($code)"
for f in "$T"/secrets/*; do cmp -s "$f" "$BOX/secrets/${f##*/}" || fail "secret changed: ${f##*/}"; done
events=$(curl -fsS "${CA[@]}" -H "Authorization: Bearer $(cat "$T/secrets/hearthold_token")" -H 'Content-Type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"upcoming_events","arguments":{"days":7}}}' "https://$IP:8444/mcp")
echo "$events" | grep -q 'Upgrade e2e' || fail "Hearthold does not see the event: $events"
[ "$(sed -n 's/^COMPOSE_PROFILES=//p' "$BOX/.env")" = "$OLD_APPS" ] || fail "applications added or removed without being asked"
st=$(box status 2>&1 || true); echo "$st" | grep -q '^paperless .*healthy' || fail "box status: $st"
[ -z "$(find "$BOX/hearthold" ! -user root)" ] || fail "hearthold/ still belongs to another account"
phone -f -o "$T/home" "https://$IP:8444/home/data" || fail "the phone connected before has to be connected again"
grep -q 'Upgrade e2e' "$T/home" || fail "the phone does not see the event any more"
[ "$HAD" = 1 ] || grep -q '"notifications": true' "$BOX/hearthold/config/hearthold.json" || fail "notifications are not offered after the upgrade"
[ "$(phone -o /dev/null -w '%{http_code}' -d '{"app":true,"lang":"fr"}' "https://$IP:8444/home/push")" = 200 ] || fail "the phone connected before cannot turn notifications on"
[ "$(phone -o /dev/null -w '%{http_code}' -d '{"turns":[{"role":"user","content":"Bonjour ?"}]}' "https://$IP:8444/home/ask")" = 403 ] || fail "an AI answers after the upgrade, and nobody chose one"
ok "the phone connected before still is, notifications are offered to it, and there is no AI"
ok "upgraded: papers, calendar, accounts, passwords, certificate and applications are the same"

# Up to 0.9 everything shared one network: nothing of the databases stays there.
left=$(docker network inspect -f '{{range .Containers}}{{.Name}} {{end}}' hearthold-box_default)
echo "$left" | grep -q 'hearthold-box-paperless-1' || fail "Paperless is not on the common network: $left"
for s in paperless-db paperless-redis paperless-tika paperless-gotenberg immich-db immich-redis immich-ml vaultwarden; do
  case " $left" in *" hearthold-box-$s-1 "*) fail "$s is still on the network of all the applications" ;; esac
done
ok "the databases have left the network of all the applications"

# The first real « box update » can now find the releases.
# 75: GitHub limits the requests, which the machines of the CI share an address for. Not a defect of the box: tried again, then said.
for n in 1 2 3; do rc=0; box update --check >"$T/out" 2>&1 || rc=$?; [ "$rc" = 75 ] || break; [ "$n" = 3 ] || sleep 30; done
if [ "$rc" = 75 ]; then echo "NOT CHECKED - box update --check: $(grep -m 1 ERROR "$T/out")"
else
  [ "$rc" = 0 ] || fail "box update --check"
  grep -qE 'up to date|is available' "$T/out" || fail "box update --check: unexpected answer"
  ok "box update --check: $(head -n 1 "$T/out")"
fi
rm -rf "$T"
echo "all good"
