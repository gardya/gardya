#!/usr/bin/env bash
# End-to-end test of a real installation, run by CI on a fresh machine (as root):
#   box/test/e2e.sh IMAGE      (a local build, e.g. hearthold:ci; « release » = the image pinned in versions.lock)
# Installs, checks what a family would use, re-installs (idempotent), uninstalls (data kept), re-installs, purges.
set -euo pipefail
export BOX_MESSAGES=en; systemctl set-environment BOX_MESSAGES=en 2>/dev/null || true   # messages are read here in English, whatever --lang
IMAGE=${1:?Hearthold image to test, e.g. hearthold:ci, or release}
IMG_FLAG=(); [ "$IMAGE" = release ] || IMG_FLAG=(--hearthold-image "$IMAGE")
HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
BOX=/opt/hearthold-box
OUT=$(mktemp)
fail() { echo "FAIL: $*" >&2; docker compose --project-directory "$BOX" -f "$BOX/compose.yaml" --env-file "$BOX/.env" logs --tail 60 >&2 || true; exit 1; }
ok() { echo "ok - $*"; }
# The pretended services of this test stop with it, however it ends: one left behind would answer the next test.
LISTENER=""
finish() { local code=$?; [ -z "$LISTENER" ] || kill "$LISTENER" 2>/dev/null || true; exit "$code"; }
trap finish EXIT
serving() { # PORT: waits until the one just started, and no other, listens there
  local seen
  for _ in $(seq 50); do
    seen=$(ss -Hltnp "sport = :$1"); case "$seen" in *"pid=$LISTENER,"*) return 0 ;; esac
    kill -0 "$LISTENER" 2>/dev/null || break
    sleep 0.2
  done
  fail "the pretended service of the test did not start, port $1 is held by: ${seen:-nothing}"
}

"$HERE/install.sh" --yes --lang fr "${IMG_FLAG[@]}"
# shellcheck disable=SC1091
. "$BOX/state.env"
IP=$(sed -n 's/^BOX_IP=//p' "$BOX/.env")
CA=(--cacert "$BOX/home/hearthold-box-root.crt")

# Secrets: files in mode 600, never in the logs of the installation.
[ "$(stat -c %a "$BOX/secrets")" = 700 ] || fail "secrets directory not 700"
for f in "$BOX"/secrets/*; do [ "$(stat -c %a "$f")" = 600 ] || fail "$f not 600"; done
[ "$(stat -c %a "$BOX/radicale/users")" = 600 ] || fail "radicale/users not 600"
ok "secrets in 600"

# Home page over HTTPS with the box's own authority.
# Read whole, then searched: « curl | grep -q » fails now and then on a long page, as grep leaves at the first match.
PAGE=$(curl -fsS "${CA[@]}" "https://$IP/") || fail "home page"
grep -q 'Paperless' <<<"$PAGE" || fail "home page without its applications"
curl -fsS "${CA[@]}" -o /dev/null "https://$IP/hearthold-box-root.crt" || fail "root certificate on the home page"
ok "home page and certificate"

# The extension for Claude Desktop, as downloaded: its bridge reaches this box with the box's certificate and the token.
EXT=$(mktemp -d); curl -fsS "${CA[@]}" -o "$EXT/h.mcpb" "https://$IP/hearthold.mcpb" || fail "Claude Desktop extension on the home page"
python3 -m zipfile -e "$EXT/h.mcpb" "$EXT/x"
grep -rqF -- "$(cat "$BOX/secrets/hearthold_token")" "$EXT/x" && fail "the Claude Desktop extension holds the token"
chmod -R a+rX "$EXT"
printf '%s' '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' | docker run --rm -i --network host -v "$EXT/x:/x:ro" --entrypoint node \
  -e HEARTHOLD_TOKEN="$(cat "$BOX/secrets/hearthold_token")" "$(sed -n 's/^IMG_HEARTHOLD=//p' "$BOX/.env")" /x/server/index.js \
  | grep -q search_documents || fail "Claude Desktop extension: no answer from the box"
rm -rf -- "$EXT"
ok "Claude Desktop extension: reaches the box, without the token inside"

# Paperless: the read-only account reads, and cannot write.
RO=$(cat "$BOX/secrets/paperless_chat_ro")
code=$(curl -s "${CA[@]}" -o /dev/null -w '%{http_code}' -H "Authorization: Token $RO" "https://$IP:8443/api/documents/")
[ "$code" = 200 ] || fail "chat-ro cannot read documents ($code)"
code=$(curl -s "${CA[@]}" -o /dev/null -w '%{http_code}' -X PATCH -H "Authorization: Token $RO" -H 'Content-Type: application/json' -d '{"name":"x"}' "https://$IP:8443/api/document_types/1/")
[ "$code" = 403 ] || fail "chat-ro can write ($code)"
ok "Paperless read-only account"

# A paper added by the administrator (as a person would, from the web page) is seen by the read-only account.
ADMIN=$(cat "$BOX/secrets/paperless_admin_password")
printf 'Facture test e2e\nMontant 12,00 EUR\n' > /tmp/e2e-facture.txt
curl -fsS "${CA[@]}" -u "admin:$ADMIN" -F document=@/tmp/e2e-facture.txt -F title=e2e-facture "https://$IP:8443/api/documents/post_document/" >/dev/null || fail "upload as admin"
seen=0
for _ in $(seq 1 90); do
  if curl -fsS "${CA[@]}" -H "Authorization: Token $RO" "https://$IP:8443/api/documents/?title__icontains=e2e-facture" | grep -q '"count":1'; then seen=1; break; fi
  sleep 2
done
[ "$seen" = 1 ] || fail "the read-only account does not see a document added by the administrator"
ok "documents added by the administrator are readable by Hearthold"

# Hearthold over HTTPS through Caddy: the rules generated from the starter types.
TOKEN=$(cat "$BOX/secrets/hearthold_token")
rules=$(curl -fsS "${CA[@]}" -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"privacy_rules","arguments":{}}}' "https://$IP:8444/mcp")
echo "$rules" | grep -q 'Facture' || fail "Facture not shown: $rules"
echo "$rules" | grep -q 'Fiche de paie' && fail "Fiche de paie shown: $rules"
code=$(curl -s "${CA[@]}" -o /dev/null -w '%{http_code}' -H 'Content-Type: application/json' -d '{}' "https://$IP:8444/mcp")
[ "$code" = 401 ] || fail "MCP without token answered $code"
ok "Hearthold MCP over HTTPS, payslips withheld"

# Calendars, budget and subscriptions, as a family would use them, then read by Hearthold.
mcp() { curl -fsS "${CA[@]}" -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d "{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"tools/call\",\"params\":{\"name\":\"$1\",\"arguments\":$2}}" "https://$IP:8444/mcp"; }
# The first paper, as the home page tells to: its deadline is there, empty; once it is filled in, Hearthold announces it.
paper() { curl -fsS "${CA[@]}" -u "admin:$ADMIN" -H 'Content-Type: application/json' "$@"; }
FIELD=$(paper "https://$IP:8443/api/custom_fields/?name__iexact=%C3%89ch%C3%A9ance" | jq '.results[] | select(.name == "Échéance") | .id')
DOC=""; for _ in $(seq 15); do
  DOC=$(paper "https://$IP:8443/api/documents/?title__icontains=e2e-facture" | jq --argjson f "$FIELD" '.results[0] | select(any(.custom_fields[]; .field == $f and .value == null)) | .id'); [ -z "$DOC" ] || break; sleep 2; done
[ -n "$DOC" ] || fail "a new paper has no deadline to fill in"
mcp upcoming_deadlines '{"days":30}' | grep -q e2e-facture && fail "a paper without a deadline is announced"
TYPE=$(paper "https://$IP:8443/api/document_types/?name__iexact=Facture" | jq '.results[0].id')
paper -X PATCH -d "{\"document_type\":$TYPE,\"custom_fields\":[{\"field\":$FIELD,\"value\":\"$(date -d '+5 days' +%F)\"}]}" -o /dev/null "https://$IP:8443/api/documents/$DOC/" || fail "deadline refused by Paperless"
mcp upcoming_deadlines '{"days":30}' | grep -q e2e-facture || fail "the deadline of the first paper is not announced"
ok "first paper: a deadline to fill in, then announced by Hearthold"
CALPW=$(cat "$BOX/secrets/radicale_family_password")
DAY=$(date -u -d tomorrow +%Y%m%d)
EVENT="BEGIN:VCALENDAR
VERSION:2.0
PRODID:-//e2e//EN
BEGIN:VEVENT
UID:e2e-rdv@hearthold
DTSTAMP:${DAY}T080000Z
DTSTART:${DAY}T090000Z
DTEND:${DAY}T100000Z
SUMMARY:Rendez-vous e2e
END:VEVENT
END:VCALENDAR"
code=$(curl -s "${CA[@]}" -o /dev/null -w '%{http_code}' -u "famille:$CALPW" -X PUT -H 'Content-Type: text/calendar' --data-binary "$EVENT" "https://$IP:8445/famille/famille/e2e.ics")
[ "$code" = 201 ] || fail "the household account cannot add an event ($code)"
code=$(curl -s "${CA[@]}" -o /dev/null -w '%{http_code}' -u "hearthold:$(cat "$BOX/secrets/radicale_hearthold_password")" -X PUT -H 'Content-Type: text/calendar' --data-binary "$EVENT" "https://$IP:8445/famille/famille/e2e2.ics")
[ "$code" = 403 ] || fail "the Hearthold calendar account can write ($code)"
events=$(mcp upcoming_events '{"days":7}')
echo "$events" | grep -q 'Rendez-vous e2e' || fail "Hearthold does not see the event: $events"
ok "calendars: the family adds, Hearthold reads (and cannot write)"

ACTPW=$(cat "$BOX/secrets/actual_password")
curl -fsS "${CA[@]}" -H 'Content-Type: application/json' -d "{\"loginMethod\":\"password\",\"password\":\"$ACTPW\"}" "https://$IP:8446/account/login" | grep -q '"token"' \
  || fail "Actual does not accept the server password set by the box"
spend=$(mcp spending_by_category '{}' || true)
echo "$spend" | grep -q 'unavailable right now' || fail "Hearthold on an empty Actual: $spend"  # details stay in the logs, not for the model
ok "budget: server password set by the box, Hearthold waits for a first budget"

code=$(curl -s "${CA[@]}" -o /dev/null -w '%{http_code}' "https://$IP:8447/")
case "$code" in 200|302) ;; *) fail "Wallos answered $code" ;; esac
# The household account exists before anyone can reach Wallos: a visitor is sent to the login page and cannot register.
wallos_login() { curl -s "${CA[@]}" -o /dev/null -w '%{http_code} %{redirect_url}' -c /dev/null --data-urlencode "username=${2:-famille}" --data-urlencode "password=$1" "https://$IP:8447/login.php"; }
to=$(curl -s "${CA[@]}" -o /dev/null -w '%{redirect_url}' "https://$IP:8447/registration.php")
case "$to" in */login.php) ;; *) fail "Wallos lets a visitor register ($to)" ;; esac
curl -s "${CA[@]}" -o /dev/null -d 'username=intrus&email=i@example.org&password=intrus-pw&confirm_password=intrus-pw&main_currency=EUR&language=fr' "https://$IP:8447/registration.php"
[ "$(docker compose --project-directory "$BOX" -f "$BOX/compose.yaml" --env-file "$BOX/.env" exec -T wallos php -r '$d=new SQLite3("/var/www/html/db/wallos.db");echo $d->querySingle("SELECT group_concat(username) FROM user");')" = famille ] || fail "a visitor could register in Wallos"
case "$(wallos_login "$(cat "$BOX/secrets/wallos_password")")" in 302*) ;; *) fail "Wallos refuses the household account" ;; esac
case "$(wallos_login wrong-password)" in 302*) fail "Wallos accepts a wrong password" ;; esac
# A browser sends the cookies of every application to each of them (same address): Caddy leaves to each its own session.
W=$(docker ps -q --filter label=com.docker.compose.project=hearthold-box --filter label=com.docker.compose.service=wallos)
# shellcheck disable=SC2016  # for PHP
printf '<?php echo $_SERVER["HTTP_COOKIE"];' | docker exec -i "$W" sh -c 'cat > /var/www/html/e2e-cookies.php'
got=$(curl -fsS "${CA[@]}" -b 'sessionid=a; theme=dark; __Secure-hearthold_home=b; immich_access_token=c; PHPSESSID=d' "https://$IP:8447/e2e-cookies.php")
docker exec "$W" rm /var/www/html/e2e-cookies.php
[ "$got" = 'theme=dark; PHPSESSID=d' ] || fail "Wallos receives the cookies of others: $got"
subs=$(mcp list_subscriptions '{}')
echo "$subs" | grep -q 'total_per_month_eur' || fail "Hearthold cannot read the Wallos database: $subs"
ok "subscriptions: household account made by the box, registration closed, Hearthold reads its database (read-only)"

# Passwords: sign-up closed, open to an invited address only, administration page out of reach.
VW="https://$IP:8449"
signup() { curl -s "${CA[@]}" -o /dev/null -w '%{http_code}' -H 'Content-Type: application/json' -d "{\"email\":\"$1\",\"name\":\"e2e\"}" "$VW/identity/accounts/register/send-verification-email"; }
code=$(signup lea@example.org); [ "$code" = 400 ] || fail "a visitor can open an account in Vaultwarden ($code)"
box invite lea@example.org >/dev/null || fail "box invite"
code=$(signup lea@example.org); [ "$code" = 200 ] || fail "Vaultwarden refuses the invited address ($code)"
code=$(signup intrus@example.org); [ "$code" = 400 ] || fail "an invitation opens Vaultwarden to everybody ($code)"
box invite lea@example.org >/dev/null 2>&1 && fail "the same address invited twice"
for p in /admin /admin/ /admin/users /ADMIN /%61dmin //admin; do
  code=$(curl -s "${CA[@]}" --path-as-is -o /dev/null -w '%{http_code}' "$VW$p"); [ "$code" = 404 ] || fail "the administration page of Vaultwarden is reachable ($p: $code)"
done
ok "passwords: sign-up closed, open to an invited address, administration page hidden"

# Photos: the household account is there and closed to visitors, a photo is stored, Hearthold's key reads and cannot write.
IM="https://$IP:8448/api"
code=$(curl -s "${CA[@]}" -o /dev/null -w '%{http_code}' -H 'Content-Type: application/json' -d '{"name":"intrus","email":"i@example.org","password":"intrus-pw"}' "$IM/auth/admin-sign-up")
[ "$code" = 400 ] || fail "Immich lets a visitor become administrator ($code)"
IMTOK=$(curl -fsS "${CA[@]}" -H 'Content-Type: application/json' -d "{\"email\":\"famille@hearthold.invalid\",\"password\":\"$(cat "$BOX/secrets/immich_password")\"}" "$IM/auth/login" | sed -n 's/.*"accessToken":"\([^"]*\)".*/\1/p')
[ -n "$IMTOK" ] || fail "Immich refuses the household account"
printf 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==' | base64 -d > /tmp/e2e.png
code=$(curl -s "${CA[@]}" -o /dev/null -w '%{http_code}' -H "Authorization: Bearer $IMTOK" -F assetData=@/tmp/e2e.png -F fileCreatedAt=2026-01-02T03:04:05.000Z -F fileModifiedAt=2026-01-02T03:04:05.000Z "$IM/assets")
[ "$code" = 201 ] || fail "Immich refuses a photo ($code)"
[ -n "$(find "$DATA_DIR/immich/library" -name '*.png' -print -quit)" ] || fail "the photo is not in $DATA_DIR/immich/library"
[ "$(stat -c %a "$DATA_DIR"/immich/db/[0-9]*)" = 700 ] || fail "the Immich database is not private"
IMKEY=$(cat "$BOX/secrets/immich_api_key")
for _ in $(seq 30); do
  seen=$(curl -fsS "${CA[@]}" -H "x-api-key: $IMKEY" -H 'Content-Type: application/json' -d '{}' "$IM/search/metadata") || fail "Hearthold's key is refused by Immich"
  case "$seen" in *'"count":1,'*) break ;; esac; sleep 1
done
[[ "$seen" == *'"count":1,'* ]] || fail "Hearthold's key does not read the photos"
code=$(curl -s "${CA[@]}" -o /dev/null -w '%{http_code}' -H "x-api-key: $IMKEY" -F assetData=@/tmp/e2e.png -F fileCreatedAt=2026-01-02T03:04:05.000Z -F fileModifiedAt=2026-01-02T03:04:05.000Z "$IM/assets")
[ "$code" = 403 ] || fail "Hearthold's key can add photos ($code)"
PAGE=$(curl -fsS "${CA[@]}" -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' "https://$IP:8444/mcp") || fail "the list of tools"
grep -q 'find_photos\|search_photos' <<<"$PAGE" || fail "Hearthold has no photo tool"
# The search model runs in « immich-ml »: Immich is told where it is, and reaches it (no search here: 2 GB to download).
curl -fsS "${CA[@]}" -H "Authorization: Bearer $IMTOK" "$IM/system-config" | grep -q '"urls":\["http://immich-ml:3003"\]' || fail "Immich does not know its search service"
docker exec "$(docker ps -q --filter label=com.docker.compose.project=hearthold-box --filter label=com.docker.compose.service=immich)" curl -fsS -m 10 http://immich-ml:3003/ping | grep -q pong || fail "Immich does not reach its search service"
ok "photos: household account made by the box, a photo stored, Hearthold's key reads only"

# Each application reaches only what it needs: not the databases of the others, nor Vaultwarden.
cid() { docker ps -q --filter label=com.docker.compose.project=hearthold-box --filter "label=com.docker.compose.service=$1"; }
reaches() { # SERVICE HOST PORT, tried from the network of SERVICE
  docker run --rm --network "container:$(cid "$1")" "$(sed -n 's/^IMG_REDIS=//p' "$BOX/.env")" nc -z -w 3 "$2" "$3" 2>/dev/null
}
for t in "paperless paperless-redis 6379" "immich immich-db 5432" "hearthold paperless 8000" "caddy vaultwarden 80"; do
  # shellcheck disable=SC2086  # three words
  reaches $t || fail "out of reach, and needed: $t"
done
for t in "wallos paperless-redis 6379" "wallos paperless-db 5432" "immich paperless-db 5432" "paperless immich-redis 6379" "hearthold vaultwarden 80" "wallos vaultwarden 80"; do
  # shellcheck disable=SC2086
  reaches $t && fail "within reach, and not needed: $t"
done
ok "each application reaches only what it needs"
if docker ps -q --filter label=com.docker.compose.project=hearthold-box | xargs docker inspect -f '{{.Name}} {{.HostConfig.PidsLimit}}' | grep -v ' 1000$'; then fail "an application has no limit of processes"; fi
ok "each application has a limit of processes"

codes=$(box pair </dev/null) || fail "box pair"
[ "$(echo "$codes" | grep -c '▀')" -gt 20 ] || fail "box pair shows no QR code: $codes"
echo "$codes" | grep -qF -- "$CALPW" && fail "box pair prints the calendar password in clear"
ok "box pair: QR codes for the home page and the calendars"

# The home page tells the state of the box. The timer is stopped here: its own checks would come between those of the test.
systemctl is-active -q hearthold-box-alerts.timer || fail "the box does not check itself"
systemctl stop hearthold-box-alerts.timer
state() { curl -fsS "${CA[@]}" "https://$IP/status.json"; }
state > "$OUT"; grep -q '"problems":\[\]' "$OUT" || { cat "$OUT"; fail "the home page does not say that all is well"; }

# Alerts: told once, when it lasts, then once more when all is well.
MSG=$(mktemp); python3 - "$MSG" <<'EOF' &
import http.server, sys
class H(http.server.BaseHTTPRequestHandler):
    def do_POST(self):
        body = self.rfile.read(int(self.headers['Content-Length'])).decode()
        with open(sys.argv[1], 'a') as f: f.write(self.path + ' ' + body.replace('\n', ' / ') + '\n')
        self.send_response(200); self.end_headers()
    def log_message(self, *a): pass
http.server.HTTPServer(('127.0.0.1', 18999), H).serve_forever()
EOF
LISTENER=$!; serving 18999
messages() { grep -c . "$MSG" || true; }
box check >"$OUT" 2>&1 || fail "box check sees a problem on a sound box"
box alerts on --to http://example.org/topic >"$OUT" 2>&1 && fail "an address in clear on the Internet is accepted"
box alerts on --to http://127.0.0.1:18998/topic >"$OUT" 2>&1 && fail "an address that does not answer is accepted"
[ ! -e "$BOX/secrets/alert_url" ] || fail "an address that does not answer is kept"
box alerts on --to http://127.0.0.1:18999/topic >"$OUT" 2>&1 || fail "box alerts on"
[ "$(messages)" = 1 ] || fail "no test message"
systemctl is-active -q hearthold-box-alerts.timer || fail "the timer of the alerts does not run"
systemctl stop hearthold-box-alerts.timer
[ "$(stat -c %a "$BOX/secrets/alert_url")" = 600 ] || fail "the address of the alerts can be read by others ($(stat -c %A "$BOX/secrets/alert_url"))"
docker stop "$(docker ps -q --filter label=com.docker.compose.project=hearthold-box --filter label=com.docker.compose.service=wallos)" >/dev/null
box check >"$OUT" 2>&1 && fail "box check does not see a stopped application"
grep -q 'wallos does not work' "$OUT" || fail "box check: unexpected message"
state > "$OUT"; grep -q '"wallos does not work' "$OUT" || fail "the home page does not tell about the stopped application"
box alerts watch; [ "$(messages)" = 1 ] || fail "told at once, before it lasts"
box alerts watch; box alerts watch
[ "$(messages)" = 2 ] || fail "a problem that lasts: $(messages) messages instead of 2"
grep -q 'wallos does not work' "$MSG" || fail "the message does not name the application"
box down >"$OUT" 2>&1 || fail "box down"
box check >"$OUT" 2>&1 || fail "box check complains about a box stopped on purpose"
box up >"$OUT" 2>&1 || fail "box up"
box alerts watch; box alerts watch
[ "$(messages)" = 3 ] || fail "all is well again: $(messages) messages instead of 3"
tail -n 1 "$MSG" | grep -q 'All is well again' || fail "all is well again: not told"
mv "$BOX/compose.yaml" "$OUT.yaml"; echo '{' > "$BOX/compose.yaml"; box check >"$OUT" 2>&1 && fail "box check: all is well with settings that cannot be read"
mv "$OUT.yaml" "$BOX/compose.yaml"; grep -q 'settings of the box cannot be read' "$OUT" || fail "unreadable settings: unexpected message"
box alerts off >/dev/null
[ ! -e "$BOX/secrets/alert_url" ] || fail "alerts off: the address is still there"
box alerts watch; [ "$(messages)" = 3 ] || fail "a message was sent with the alerts off"
state > "$OUT"; grep -q '"problems":\[\]' "$OUT" || fail "the home page does not say that all is well again"
systemctl start hearthold-box-alerts.timer
kill "$LISTENER"; LISTENER=""
ok "alerts: told once when it lasts, then when all is well"

# iPhone: the profile is offered while the command waits, with the type Safari expects, and to nobody afterwards.
CADDY=$(docker ps -q --filter label=com.docker.compose.project=hearthold-box --filter label=com.docker.compose.service=caddy)
sleep 25 | box pair --iphone >"$OUT" 2>&1 & PAIR=$!
P=""; for _ in $(seq 20); do P=$(docker exec "$CADDY" find /srv/pair -name '*.mobileconfig' -size +0 | head -n 1); [ -n "$P" ] && break; sleep 1; done
[ -n "$P" ] || { cat "$OUT"; fail "box pair --iphone makes no profile"; }
PURL="https://$IP/${P#/srv/}"
curl -fsS "${CA[@]}" -o "$OUT.profile" -w '%{content_type}' "$PURL" | grep -qx 'application/x-apple-aspen-config' || fail "the profile has not the type Safari expects"
grep -qF "<string>$CALPW</string>" "$OUT.profile" || fail "the profile has not the password of the calendars"
rm -f "$OUT.profile"
wait "$PAIR" || fail "box pair --iphone"
grep -qF -- "$CALPW" "$OUT" && fail "box pair --iphone prints the calendar password in clear"
grep -qF -- "$(basename "$(dirname "$P")")" "$OUT" && fail "box pair --iphone prints the address of the profile in clear"
code=$(curl -s "${CA[@]}" -o /dev/null -w '%{http_code}' "$PURL"); [ "$code" = 404 ] || fail "the profile is still offered afterwards ($code)"
[ -z "$(find "$BOX" "$DATA_DIR" -name "*.mobileconfig")" ] || fail "the profile was written on the disk"
ok "box pair --iphone: calendar profile offered for the time of the command only"
# The passwords on a page of the box, for the time of the command: from the home network, never on the disk nor in the terminal.
mkfifo "$OUT.in"; box secrets share budget photos <"$OUT.in" >"$OUT" 2>&1 & SHARE=$!
exec 9>"$OUT.in"   # held open: the page stays until Enter
for _ in $(seq 40); do grep -q 'Enter to close' "$OUT" && break; sleep 1; done   # and must still be there by then
P=""; for _ in $(seq 20); do P=$(docker exec "$CADDY" find /srv/pair -name index.html -size +0 | head -n 1); [ -n "$P" ] && break; sleep 1; done
[ -n "$P" ] || { cat "$OUT"; fail "box secrets share makes no page"; }
code=$(basename "$(dirname "$P")")
curl -fsS "${CA[@]}" -D "$OUT.h" -o "$OUT.p" "https://$IP/pair/$code/" || fail "the page of the passwords is not served"
grep -qF -- "$(cat "$BOX/secrets/actual_password")" "$OUT.p" || fail "the page of the passwords does not hold them"
grep -qF -- "$(cat "$BOX/secrets/paperless_admin_password")" "$OUT.p" && fail "a password that was not asked for is on the page"
grep -qi '^cache-control: no-store' "$OUT.h" || fail "the page of the passwords can be kept by the browser"
echo >&9; exec 9>&-; rm -f "$OUT.in"
wait "$SHARE" || fail "box secrets share"
grep -qF "/pair/$code/" "$OUT" || fail "box secrets share does not give the address"
grep -qF -- "$(cat "$BOX/secrets/actual_password")" "$OUT" && fail "box secrets share prints a password"
[ "$(curl -s "${CA[@]}" -o /dev/null -w '%{http_code}' "https://$IP/pair/$code/")" = 404 ] || fail "the page of the passwords outlives the command"
grep -rqF "$code" "$BOX" 2>/dev/null && fail "the page of the passwords was written on the disk"
rm -f "$OUT.h" "$OUT.p"
ok "box secrets share: the passwords asked for, on a page in memory, for the time of the command"

# What to join to a request for help: useful, and nothing of this household in it.
rep=$(box report </dev/null) || fail "box report"
printf '%s\n' "$rep"
grep -Eq '^hearthold +running +healthy ' <<< "$rep" || fail "box report does not show the applications"
grep -Eq '^paperless-db +running +healthy +0 +0 +no +17 +[0-9]' <<< "$rep" || fail "box report does not show a version, or the errors in the logs"
for w in "$IP" e2e-facture Rendez-vous famille "$DATA_DIR" "$ADMIN" "$TOKEN" "$RO" "$CALPW"; do
  if grep -qiF -- "$w" <<< "$rep"; then fail "box report holds something private (word of ${#w} letters)"; fi
done
ok "box report: the state of the box, nothing of the household"
mkfifo "$OUT.in"; box report --share <"$OUT.in" >"$OUT" 2>&1 & SHARE=$!
exec 9>"$OUT.in"   # held open: the page stays until Enter
for _ in $(seq 90); do grep -q 'Enter to close' "$OUT" && break; kill -0 "$SHARE" 2>/dev/null || break; sleep 1; done
P=""; for _ in 1 2 3; do P=$(docker exec "$CADDY" find /srv/pair -name index.html -size +0 | head -n 1); [ -n "$P" ] && break; sleep 1; done
[ -n "$P" ] || { cat "$OUT"; fail "box report --share makes no page"; }
curl -fsS "${CA[@]}" "https://$IP/pair/$(basename "$(dirname "$P")")/" | grep -Eq '^hearthold +running +healthy ' || fail "the page of the report does not hold it"
echo >&9; exec 9>&-; rm -f "$OUT.in"
wait "$SHARE" || fail "box report --share"
ok "box report --share: the report on a page, to copy it"

# The papers of a file: a PDF made by the box's Gotenberg goes in Paperless, comes back stamped on a page of the box, then is gone.
# « release »: the image published before this command existed cannot make it. Skipped by itself only then.
if [ "$IMAGE" = release ] && ! docker compose --project-directory "$BOX" exec -T hearthold grep -q recipient /app/src/cli.mjs </dev/null; then
  echo "skipped - box dossier: not in the published image yet"
else
box dossier </dev/null | grep '^logement' >/dev/null || fail "box dossier does not list the known files"
docker compose --project-directory "$BOX" exec -T hearthold node -e 'const f = new FormData(); f.append("files", new Blob(["<h1>Quittance e2e</h1>"]), "index.html");
  fetch("http://paperless-gotenberg:3000/forms/chromium/convert/html", { method: "POST", body: f }).then(async (r) => process.stdout.write(Buffer.from(await r.arrayBuffer())))' > /tmp/e2e-quittance.pdf </dev/null || fail "Hearthold does not reach Gotenberg"
curl -fsS "${CA[@]}" -u "admin:$ADMIN" -F document=@/tmp/e2e-quittance.pdf -F title=e2e-quittance -F "document_type=$TYPE" -o /dev/null "https://$IP:8443/api/documents/post_document/" || fail "upload of a PDF"
for _ in $(seq 90); do paper "https://$IP:8443/api/documents/?title__icontains=e2e-quittance" | grep -q '"count":1' && break; sleep 2; done
mkfifo "$OUT.in"; box dossier logement --recipient 'Agence Dupont' <"$OUT.in" >"$OUT" 2>&1 & SHARE=$!
exec 9>"$OUT.in"   # held open: the page stays until Enter
for _ in $(seq 120); do grep -q 'Enter to close' "$OUT" && break; kill -0 "$SHARE" 2>/dev/null || break; sleep 1; done
page=$(grep -o 'https://[^ ]*/pair/[a-z0-9]*/' "$OUT" | head -n 1); [ -n "$page" ] || { cat "$OUT"; fail "box dossier makes no page"; }
pdf=$(curl -fsS "${CA[@]}" "$page" | sed -n 's/.*download="\([^"]*\.pdf\)".*/\1/p')
[ "$(curl -fsS "${CA[@]}" "$page$pdf" | head -c 5)" = %PDF- ] || fail "the file of box dossier is not a PDF"
echo >&9; exec 9>&-; rm -f "$OUT.in"
wait "$SHARE" || fail "box dossier"
[ "$(curl -s "${CA[@]}" -o /dev/null -w '%{http_code}' "$page$pdf")" = 404 ] || fail "the file of box dossier outlives the command"
rm -f /tmp/e2e-quittance.pdf
ok "box dossier: the papers in one PDF, on a page in memory, for the time of the command"
fi

# The household's screen: a phone is connected with a one-time code, then cut off.
HOME_URL="https://$IP:8444/home"; JAR=$(mktemp); OUT=$(mktemp)
json_post() { curl -s "${CA[@]}" -o /dev/null -w '%{http_code}' -b "$JAR" -c "$JAR" -H "Origin: https://$IP:8444" -H 'Content-Type: application/json' -d "$2" "$HOME_URL/$1"; }
home_code() { curl -s "${CA[@]}" -o "$OUT.home" -w '%{http_code}' -b "$JAR" "$HOME_URL/data"; }
PAGE=$(curl -fsS "${CA[@]}" "$HOME_URL/") || fail "the household's screen does not answer"
grep -q 'app.mjs' <<<"$PAGE" || fail "the household's screen is not served"
[ "$(home_code)" = 401 ] || fail "the household's screen shows its data to anyone"
CODE=$(box devices add --json 2>/dev/null </dev/null | sed -n 's/.*"code":"\([^"]*\)".*/\1/p'); [ -n "$CODE" ] || fail "box devices add gives no code"
[ "$(json_post pair "{\"code\":\"$CODE\"}")" = 200 ] || fail "the code of a phone is refused"
[ "$(json_post pair "{\"code\":\"$CODE\"}")" = 401 ] || fail "the code of a phone works twice"
[ "$(home_code)" = 200 ] || fail "a connected phone sees nothing"
grep -q '"events":\[' "$OUT.home" || fail "the household's screen has no appointments: $(cut -c1-300 "$OUT.home")"
grep -q '"deadlines":\[' "$OUT.home" || fail "the household's screen has no deadlines: $(cut -c1-300 "$OUT.home")"

# The AI chosen by the household: a pretended service, that wants a key and calls the tool it is given.
SEEN=$(mktemp); AI_KEY="sk-e2e-$RANDOM$RANDOM"; printf '%s\n' "$AI_KEY" > "$OUT.key"
[ "$(json_post ask '{"turns":[{"role":"user","content":"Bonjour ?"}]}')" = 403 ] || fail "an AI answers before anyone chose one"
python3 - "$SEEN" "$OUT.key" <<'EOF' &
import http.server, json, sys
key = open(sys.argv[2]).read().strip()
class H(http.server.BaseHTTPRequestHandler):
    def do_POST(self):
        b = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
        ok = self.headers.get('Authorization') == 'Bearer ' + key
        with open(sys.argv[1], 'a') as f: f.write(('ok ' if ok else 'refused ') + b['model'] + '\n')
        names = [t['function']['name'] for t in b.get('tools', [])]
        m = {'content': 'Tout va bien, dit le faux modele.'}
        if 'hearthold_test' in names: m = {'content': '', 'tool_calls': [{'id': '1', 'type': 'function', 'function': {'name': 'hearthold_test', 'arguments': '{}'}}]}
        r = json.dumps({'choices': [{'message': m}], 'usage': {'prompt_tokens': 10, 'completion_tokens': 5}}).encode()
        self.send_response(200 if ok else 401); self.send_header('Content-Length', str(len(r))); self.end_headers(); self.wfile.write(r)
    def log_message(self, *a): pass
http.server.ThreadingHTTPServer(('0.0.0.0', 18997), H).serve_forever()
EOF
LISTENER=$!; serving 18997
echo wrong > "$OUT.bad"; box ai on --url "http://$IP:18997/v1" --model e2e-model --key-file "$OUT.bad" >"$OUT" 2>&1 </dev/null && fail "box ai: a wrong key is accepted"
[ ! -s "$BOX/secrets/llm_key" ] || fail "box ai: a wrong key is kept"
box ai on --url "http://$IP:18997/v1" --model e2e-model --key-file "$OUT.key" >"$OUT" 2>&1 </dev/null || fail "box ai on: $(tail -5 "$OUT")"
[ "$(stat -c %a "$BOX/secrets/llm_key")" = 600 ] || fail "box ai: the key can be read by others"
grep -qrF -- "$AI_KEY" "$OUT" "$BOX/hearthold" "$BOX/.env" "$BOX/state.env" && fail "box ai: the key is written elsewhere"
box logs hearthold >"$OUT.logs" 2>&1 || fail "box logs hearthold"
grep -qF -- "$AI_KEY" "$OUT.logs" && fail "box ai: the key is in the logs"
[ "$(json_post ask '{"turns":[{"role":"user","content":"Bonjour ?"}]}')" = 200 ] || fail "a question from a phone has no answer"
grep -c '^ok e2e-model' "$SEEN" | grep -qx 2 || fail "box ai: the model was not asked twice (trial, question): $(cat "$SEEN")"
box setup --yes "${IMG_FLAG[@]}" >"$OUT" 2>&1 </dev/null || fail "box setup with an AI: $(tail -5 "$OUT")"
box ai >"$OUT" 2>&1 </dev/null; grep -q e2e-model "$OUT" || fail "box ai: lost by a new installation"
[ "$(cat "$BOX/secrets/llm_key")" = "$AI_KEY" ] || fail "box ai: key lost by a new installation"
box ai off >"$OUT" 2>&1 </dev/null || fail "box ai off: $(tail -5 "$OUT")"
[ ! -s "$BOX/secrets/llm_key" ] || fail "box ai off: the key is still there"
[ "$(json_post ask '{"turns":[{"role":"user","content":"Bonjour ?"}]}')" = 403 ] || fail "box ai off: a question is still answered"
kill "$LISTENER"; LISTENER=""; rm -f "$OUT.key" "$OUT.bad" "$OUT.logs" "$SEEN"
ok "box ai: tried before it is kept, asked from a phone, key erased when it is turned off"

# A problem of the box told to that phone, as the Hearthold application asks for it.
notice() { curl -s "${CA[@]}" -b "$JAR" -H "Origin: https://$IP:8444" -H 'Content-Type: application/json' -d '{"poll":true}' "$HOME_URL/push"; }
box alerts on --phones >"$OUT" 2>&1 </dev/null && fail "alerts to phones that nobody turned on"
[ ! -e "$BOX/alerts.phones" ] || fail "alerts on for phones, with no phone"
[ "$(json_post push '{"app":true,"lang":"en"}')" = 200 ] || fail "notifications are not offered to the phone"
box alerts on --phones >"$OUT" 2>&1 </dev/null || fail "box alerts on --phones: $(tail -5 "$OUT")"
systemctl stop hearthold-box-alerts.timer
SAID=$(notice); case "$SAID" in *'"box:'*) ;; *) fail "the test alert did not reach the phone: $SAID" ;; esac
box alerts off >/dev/null; systemctl start hearthold-box-alerts.timer
ok "box alerts on --phones: told to the phone that said yes"

DEV=$(box devices </dev/null | awk 'NR == 1 {print $1}'); box devices remove "$DEV" </dev/null >/dev/null || fail "box devices remove"
[ "$(home_code)" = 401 ] || fail "a phone removed still sees the data"
ok "box devices: a phone connected once, then cut off"

# Papers added from a phone: seen by Hearthold's account, never readable with the token that adds them.
paperless_py() { docker compose --project-directory "$BOX" -f "$BOX/compose.yaml" --env-file "$BOX/.env" exec -T paperless bash -c "$(cat "$BOX/lib/paperless-shell.sh")"; }
deposit_code() { box devices add --deposit --json 2>"$OUT.err" </dev/null | sed -n 's/.*"code":"\([^"]*\)".*/\1/p' || true; }
[ ! -s "$BOX/secrets/paperless_deposit" ] || fail "an account that writes in Paperless exists before anyone asked"
CODE=$(deposit_code); [ -n "$CODE" ] || fail "box devices add --deposit: $(cat "$OUT.err")"
[ "$(json_post pair "{\"code\":\"$CODE\"}")" = 200 ] || fail "the code of a phone that adds papers is refused"
docker compose --project-directory "$BOX" -f "$BOX/compose.yaml" --env-file "$BOX/.env" exec -T hearthold node -e '
  const text = "BT /F1 24 Tf 60 700 Td (Facture e2e depot 34,00 EUR) Tj ET";
  const o = ["<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>",
    `<< /Length ${text.length} >>\nstream\n${text}\nendstream`, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"];
  let s = "%PDF-1.4\n"; const at = o.map((b, i) => { const n = s.length; s += `${i + 1} 0 obj\n${b}\nendobj\n`; return n; }), x = s.length;
  process.stdout.write(`${s}xref\n0 6\n0000000000 65535 f \n${at.map((n) => String(n).padStart(10, "0") + " 00000 n \n").join("")}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${x}\n%%EOF\n`);' > "$OUT.pdf" </dev/null
curl -s "${CA[@]}" -o "$OUT.home" -b "$JAR" -H "Origin: https://$IP:8444" -H 'Content-Type: application/octet-stream' -H 'X-File-Name: e2e-depot.pdf' --data-binary "@$OUT.pdf" "$HOME_URL/deposit"
TASK=$(sed -n 's/.*"task":"\([^"]*\)".*/\1/p' "$OUT.home"); [ -n "$TASK" ] || fail "a phone cannot add a paper: $(cat "$OUT.home")"
for _ in $(seq 1 90); do
  state=$(curl -s "${CA[@]}" -b "$JAR" "$HOME_URL/deposit?task=$TASK"); case "$state" in *pending*) sleep 2 ;; *) break ;; esac
done
[ "$state" = '{"state":"added"}' ] || fail "a paper added from a phone: $state"
count() { curl -s "${CA[@]}" -H "Authorization: Token $1" "https://$IP:8443/api/documents/?title__icontains=$2"; }
count "$RO" e2e-depot | grep -q '"count":1' || fail "Hearthold's account does not see a paper added from a phone"
DEP=$(cat "$BOX/secrets/paperless_deposit"); ID=$(count "$RO" e2e-depot | sed -n 's/.*"results":\[{"id":\([0-9]*\).*/\1/p'); [ -n "$ID" ] || fail "no number for the paper added from a phone"
for p in "" "$ID/" "$ID/download/" "$ID/preview/" "$ID/thumb/" "$ID/metadata/"; do
  code=$(curl -s "${CA[@]}" -o /dev/null -w '%{http_code}' -H "Authorization: Token $DEP" "https://$IP:8443/api/documents/$p")
  [ "$code" = 403 ] || fail "the token that adds papers reads documents/$p ($code)"
done
owner=$(printf 'from documents.models import Document\nprint("OWNER", Document.objects.get(title="e2e-facture").owner)\n' | paperless_py 2>/dev/null | sed -n 's/^OWNER //p')
[ "$owner" = admin ] || fail "the paper of another account lost its owner ($owner)"
[ -n "$(deposit_code)" ] || fail "box devices add --deposit a second time: $(cat "$OUT.err")"
flows=$(printf 'from documents.models import Workflow\nw = Workflow.objects.filter(name__contains="added from a phone")\nprint("FLOWS", w.count())\nw.update(enabled=False)\n' | paperless_py 2>/dev/null | sed -n 's/^FLOWS //p')
[ "$flows" = 1 ] || fail "workflows for the papers added from a phone: $flows"
[ -z "$(deposit_code)" ] || fail "a disabled workflow is not noticed"
grep -q 'disabled or was changed' "$OUT.err" || fail "a disabled workflow is not explained: $(cat "$OUT.err")"
printf 'from documents.models import Workflow\nfrom django.contrib.auth.models import User\nWorkflow.objects.filter(name__contains="added from a phone").delete()\nUser.objects.filter(username="depot").delete()\n' | paperless_py >/dev/null 2>&1
[ -n "$(deposit_code)" ] || fail "not repaired after a restoration without the account: $(cat "$OUT.err")"
[ "$DEP" != "$(cat "$BOX/secrets/paperless_deposit")" ] || fail "the token of the deleted account was kept"
box devices </dev/null | awk '{print $1}' | while read -r d; do box devices remove "$d" </dev/null >/dev/null || true; done
rm -f "$JAR" "$OUT.home" "$OUT.pdf" "$OUT.err"
ok "papers added from a phone: seen by Hearthold, unreadable with the token that adds them, one workflow, a disabled one noticed"

st=$(box status 2>&1 || true)
echo "$st" | grep -q '^paperless .*healthy' || fail "box status: $st"
echo "$st" | grep -q 'no longer an address' && fail "box status: false alarm on the address: $st"
st=$(setpriv --reuid 65534 --regid 65534 --clear-groups box status </dev/null 2>&1 || true)
case "$st" in *'sudo box status'*) ;; *) fail "an ordinary account is not told to use sudo: $st" ;; esac
st=$(script -qec 'setpriv --reuid 65534 --regid 65534 --clear-groups box update --help' /dev/null </dev/null 2>&1 || true)
case "$st" in *--skip-backup*) ;; *) fail "an ordinary account cannot read the help: $st" ;; esac
ok "box status"
# Installed with --lang fr, and not told to speak English this time.
said=$(env -u BOX_MESSAGES box apps); echo "$said" | grep -Eq '^adguard +pas installé$' || fail "a box installed in French does not speak French: $said"
said=$(env -u BOX_MESSAGES box check || true); [ "$said" = "Tout va bien." ] || fail "box check in French: $said"
ok "messages in the language of the box"

# The router gave the machine another address: box status says so, and the command it shows repairs the box.
sed -i 's/^BOX_IP=.*/BOX_IP=203.0.113.99/' "$BOX/.env"
sed -i "s#https://$IP#https://203.0.113.99#g" "$BOX/hearthold/extra.json" "$BOX/hearthold/written.json" "$BOX/hearthold/config/hearthold.json"   # the three files of a box installed there
st=$(box status 2>&1 || true)
echo "$st" | grep -q 'installed on 203.0.113.99, which is no longer an address' || fail "box status does not see a changed address: $st"
warned=$(box pair </dev/null 2>&1 >/dev/null || true)
echo "$warned" | grep -q 'no longer an address' || fail "box pair does not see a changed address: $warned"
"$HERE/install.sh" --yes "${IMG_FLAG[@]}" >/dev/null   # the command shown: no option, the settings are remembered
grep -qx "BOX_IP=$IP" "$BOX/.env" || fail "install.sh did not find the new address"
grep -q "https://$IP:8443" "$BOX/hearthold/config/hearthold.json" || fail "Hearthold keeps giving links to the old address"
grep -q '203.0.113.99' "$BOX/hearthold/config/hearthold.json" && fail "the old address is still in the configuration of Hearthold"
st=$(box status 2>&1 || true)
echo "$st" | grep -q 'no longer an address' && fail "box status still warns after the repair: $st"
curl -fsS "${CA[@]}" -o /dev/null "https://$IP/" || fail "home page after a change of address"
ok "a changed address is reported, and repaired by the command shown"

# Local network only: a client from a public address (a Docker network in TEST-NET-3) is cut off by Caddy.
docker network create --subnet 203.0.113.0/24 e2e-outside >/dev/null
CADDY_ID=$(docker ps -q --filter label=com.docker.compose.project=hearthold-box --filter label=com.docker.compose.service=caddy)
docker network connect --ip 203.0.113.10 e2e-outside "$CADDY_ID"
# Asked by its usual address (--resolve), so that only the source address differs from a family's request.
out=$(docker run --rm --network e2e-outside --ip 203.0.113.20 curlimages/curl:8.11.1 -sk -o /dev/null -w '%{http_code}' \
  --resolve "$IP:8443:203.0.113.10" "https://$IP:8443/api/" || true)
case "$out" in 000) ;; *) fail "Paperless answered a client outside the local network ($out)" ;; esac
out=$(docker run --rm --network e2e-outside --ip 203.0.113.20 curlimages/curl:8.11.1 -sk -o /dev/null -w '%{http_code}' \
  --resolve "$IP:8444:203.0.113.10" -H 'Content-Type: application/json' -d '{}' "https://$IP:8444/mcp" || true)
case "$out" in 000) ;; *) fail "Hearthold answered a client outside the local network ($out)" ;; esac
docker network disconnect e2e-outside "$CADDY_ID"; docker network rm e2e-outside >/dev/null
ok "clients outside the local network are cut off"

# The Caddyfile written with a domain is valid for Caddy (not started: no certificate can be obtained in CI).
DOM=$(mktemp -d)
"$HERE/install.sh" --dry-run --install-dir "$DOM" --ip "$IP" --domain maison.example.org >/dev/null
docker run --rm -v "$DOM/caddy:/etc/caddy:ro" "$(sed -n 's/^IMG_CADDY=//p' "$BOX/.env")" caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null 2>&1 \
  || fail "Caddyfile with a domain is not valid"
grep -c 'import local_only' "$DOM/caddy/Caddyfile" | grep -qx 8 || fail "a site with a domain is not local only"
rm -rf "$DOM"
ok "Caddyfile with a domain: valid, local network only"

# Settings changed on a running box reach the running containers: --public opens, --local closes again.
outside() { # HTTP code a client outside the local network gets from Paperless (000: cut off)
  local id; id=$(docker ps -q --filter label=com.docker.compose.project=hearthold-box --filter label=com.docker.compose.service=caddy)
  docker network create --subnet 203.0.113.0/24 e2e-outside >/dev/null
  docker network connect --ip 203.0.113.10 e2e-outside "$id"
  docker run --rm --network e2e-outside --ip 203.0.113.20 curlimages/curl:8.11.1 -sk -o /dev/null -w '%{http_code}' \
    --resolve "$IP:8443:203.0.113.10" "https://$IP:8443/api/" || true
  docker network disconnect e2e-outside "$id" >/dev/null; docker network rm e2e-outside >/dev/null
}
"$HERE/install.sh" --yes --public "${IMG_FLAG[@]}" >/dev/null
out=$(outside); case "$out" in ''|000) fail "--public on a running box: still closed ($out)" ;; esac
# An application taken out stops, and is not served any more; its data stays.
"$HERE/install.sh" --yes --local --apps radicale,actual "${IMG_FLAG[@]}" >/dev/null
out=$(outside); [ "$out" = 000 ] || fail "--local on a running box: still open to all ($out)"
[ -z "$(docker ps -aq --filter label=com.docker.compose.project=hearthold-box --filter label=com.docker.compose.service=wallos)" ] || fail "Wallos still there after --apps without it"
curl -s "${CA[@]}" -o /dev/null --max-time 10 "https://$IP:8447/" && fail "Wallos still served after --apps without it"
[ -s "$DATA_DIR/wallos/db/wallos.db" ] || fail "data of Wallos deleted by --apps without it"
"$HERE/install.sh" --yes --apps radicale,actual,wallos "${IMG_FLAG[@]}" >/dev/null
case "$(wallos_login "$(cat "$BOX/secrets/wallos_password")")" in 302*) ;; *) fail "Wallos put back by --apps: the household account does not work" ;; esac
# The port of an application left out may be used by something else.
python3 -m http.server 8448 --bind "$IP" >/dev/null 2>&1 & other=$!
sleep 1; "$HERE/install.sh" --yes "${IMG_FLAG[@]}" >/dev/null || fail "a port of an application left out blocks the installation"
kill "$other"
ok "--public, --local and --apps apply to a running box"

# An installation that fails half-way leaves the box closed and says so; running it again repairs it. (An image that is
# not Hearthold makes the wiring fail.)
said=$("$HERE/install.sh" --yes --hearthold-image "$(sed -n 's/^IMG_REDIS=//p' "$BOX/.env")" 2>&1 >/dev/null) && fail "installed with an image that is not Hearthold"
echo "$said" | grep -q 'the box is closed' || fail "a failed installation does not say that the box is closed: $said"
curl -s "${CA[@]}" -o /dev/null --max-time 10 "https://$IP/" && fail "the box is open after a failed installation"
"$HERE/install.sh" --yes "${IMG_FLAG[@]}" >/dev/null
curl -fsS "${CA[@]}" -o /dev/null "https://$IP/" || fail "home page after the repair"
ok "a failed installation leaves the box closed, the next one repairs it"

# Re-run: same secrets, configuration kept.
sum() { cat "$BOX"/secrets/* "$BOX/hearthold/config/privacy.json" | sha256sum; }
before=$(sum)
"$HERE/install.sh" --yes --lang fr "${IMG_FLAG[@]}" >/dev/null
[ "$(sum)" = "$before" ] || fail "re-install changed secrets or configuration"
ok "re-install is idempotent"

# Uninstall keeps the data; installing again finds it (same admin password still works).
box uninstall
[ -d "$DATA_DIR/paperless/media" ] || fail "data deleted by uninstall"
[ -z "$(docker ps -q --filter label=com.docker.compose.project=hearthold-box)" ] || fail "containers left"
"$HERE/install.sh" --yes --lang fr "${IMG_FLAG[@]}" >/dev/null
ADMIN=$(cat "$BOX/secrets/paperless_admin_password")
code=$(curl -s "${CA[@]}" -o /dev/null -w '%{http_code}' -X POST -H 'Content-Type: application/json' -d "{\"username\":\"admin\",\"password\":\"$ADMIN\"}" "https://$IP:8443/api/token/")
[ "$code" = 200 ] || fail "admin login after re-install ($code)"
ok "uninstall keeps the data, re-install finds it"

# Purge deletes only what the box made.
echo keep > "$DATA_DIR/someone-elses-file.txt"
echo nope | box uninstall --purge >/dev/null 2>&1 && fail "purge without the typed confirmation"
[ -d "$DATA_DIR/paperless" ] || fail "purge without confirmation deleted data"
[ -n "$(docker ps -q --filter label=com.docker.compose.project=hearthold-box)" ] || fail "purge without confirmation stopped the box"
echo supprimer | box uninstall --purge
if [ -e "$DATA_DIR/paperless" ] || [ -e "$DATA_DIR/.hearthold-box" ]; then fail "purge left the box data"; fi
[ -f "$DATA_DIR/someone-elses-file.txt" ] || fail "purge deleted a file the box did not make"
[ ! -e "$BOX" ] || fail "purge left $BOX"
ok "purge deletes the box's folders only"

# Root alone writes in the folders of the box: a link put there by another account would be followed by root.
root_only() {
  local f; f=$(find "$BOX" -path "$BOX/secrets" -prune -o \( ! -user root -o -perm /022 \) ! -type l ! -path "$BOX/radicale/users" -print)
  [ -z "$f" ] || fail "not root's alone: $f"
}

# A data folder that already holds other files: the box uses a subfolder, and its purge leaves the rest.
NAS="/srv/family nas"   # a space in the name, on purpose
mkdir -p "$NAS" && echo family > "$NAS/photos.txt"
"$HERE/install.sh" --yes --lang en --apps actual "${IMG_FLAG[@]}" --data-dir "$NAS" >/dev/null
grep -qxF "DATA_DIR=$NAS/hearthold-box" "$BOX/.env" || fail "box files mixed with others in $NAS"
# Run again without options: same folder, language and applications. A box in use never restarts on an empty folder.
"$HERE/install.sh" --yes "${IMG_FLAG[@]}" >/dev/null
for l in "DATA_DIR=$NAS/hearthold-box" BOX_LANG=en COMPOSE_PROFILES=paperless,actual BOX_PUBLIC=0; do
  grep -qxF "$l" "$BOX/.env" || fail "setting not kept by a re-run: $l"
done
"$HERE/install.sh" --yes "${IMG_FLAG[@]}" --data-dir /srv/elsewhere >/dev/null 2>&1 && fail "a box in use restarted on an empty folder"
[ ! -e /srv/elsewhere ] || fail "a refused --data-dir was created"
curl -fsS "${CA[@]}" -o /dev/null "https://$IP/" || fail "a refused installation stopped the box"
st=$(box status 2>&1 || true)
echo "$st" | grep -q '^paperless .*healthy' || fail "box status with a space in the data folder: $st"
ok "settings are remembered by a re-run"
root_only
# As left by the 0.8: the folder given to uid 1000, which puts a link in it.
echo keep > /root/e2e-canary; chmod 600 /root/e2e-canary
chown -R 1000:1000 "$BOX/hearthold"; mv "$BOX/hearthold/extra.json" "$BOX/hearthold/extra.bak"; ln -s /root/e2e-canary "$BOX/hearthold/extra.json"
"$HERE/install.sh" --yes "${IMG_FLAG[@]}" >"$OUT" 2>&1 && fail "a link in hearthold/ was accepted"
grep -q 'is not a plain file' "$OUT" || fail "a link in hearthold/: unexpected message"
[ "$(cat /root/e2e-canary) $(stat -c %a /root/e2e-canary)" = "keep 600" ] || fail "root followed a link of another account"
unlink "$BOX/hearthold/extra.json"; mv "$BOX/hearthold/extra.bak" "$BOX/hearthold/extra.json"
"$HERE/install.sh" --yes "${IMG_FLAG[@]}" >"$OUT" 2>&1 || { tail -30 "$OUT"; fail "installation over a folder that belonged to uid 1000"; }
root_only
ok "the settings of the box belong to root alone, a link put there is refused"
# An application added later is served, and read by Hearthold.
"$HERE/install.sh" --yes "${IMG_FLAG[@]}" --apps radicale,actual,wallos,adguard,tailscale >"$OUT" 2>&1 || { tail -30 "$OUT"; fail "applications added later"; }
TOKEN=$(cat "$BOX/secrets/hearthold_token")
code=$(curl -s "${CA[@]}" -o /dev/null -w '%{http_code}' -u "family:$(cat "$BOX/secrets/radicale_family_password")" -X PUT -H 'Content-Type: text/calendar' --data-binary "$EVENT" "https://$IP:8445/family/family/e2e.ics")
[ "$code" = 201 ] || fail "calendars added later are not served ($code)"
events=$(mcp upcoming_events '{"days":7}')
echo "$events" | grep -q 'Rendez-vous e2e' || fail "Hearthold does not see calendars added later: $events"
case "$(wallos_login "$(cat "$BOX/secrets/wallos_password")" family)" in 302*) ;; *) fail "Wallos added later: no household account" ;; esac
ok "applications added later are served, with their account, and read by Hearthold"
# AdGuard: resolves, blocks, asks for its password, never shows its first-run page.
grep -q 'does not find names' "$OUT" && fail "AdGuard does not resolve"
grep -q 'adguard: household account and settings done' "$OUT" || fail "AdGuard kept its factory settings"
st=$(box status 2>&1 || true); echo "$st" | grep -q '^adguard .*healthy' || fail "AdGuard is not healthy: $st"
nslookup -timeout=5 example.com "$IP" | grep -A9 'Name:' | grep -q '^Address' || fail "the box does not answer DNS requests"
for _ in $(seq 30); do blocked=$(nslookup -timeout=5 doubleclick.net "$IP" || true); case "$blocked" in *'Address: 0.0.0.0'*) break ;; esac; sleep 2; done
case "$blocked" in *'Address: 0.0.0.0'*) ;; *) fail "advertising is not blocked: $blocked" ;; esac
code=$(curl -s "${CA[@]}" -o /dev/null -w '%{http_code}' "https://$IP:8450/control/status"); [ "$code" = 401 ] || fail "AdGuard does not ask for a password ($code)"
code=$(curl -s "${CA[@]}" -o /dev/null -w '%{http_code}' -u "family:$(cat "$BOX/secrets/adguard_password")" "https://$IP:8450/control/status"); [ "$code" = 200 ] || fail "AdGuard refuses the household account ($code)"
curl -s -o /dev/null -m 3 "http://$IP:3000/" && fail "the first-run page of AdGuard is published"
# Access from outside: not signed in here, so only the link is checked, and the way it would take to the box.
for _ in $(seq 20); do link=$(box remote 2>&1 || true); case "$link" in *https://login.tailscale.com/*) break ;; esac; sleep 3; done
case "$link" in *https://login.tailscale.com/*) ;; *) fail "box remote gives no sign-in link: $link" ;; esac
TSC=$(docker ps -q --filter label=com.docker.compose.project=hearthold-box --filter label=com.docker.compose.service=tailscale)
docker exec "$TSC" wget -q --no-check-certificate -T 10 -O /dev/null "https://$IP/" || fail "Tailscale does not reach the box by its address"
docker exec "$TSC" wget -q -T 5 -O /dev/null http://paperless:8000/ 2>/dev/null && fail "Tailscale reaches Paperless without going through Caddy"
ok "access from outside: sign-in link, reaches the box through Caddy only"
# By the command of the box, with the installer it kept: the folder it was installed from is not needed.
box apps add nonsense >/dev/null 2>&1 && fail "box apps accepts an unknown application"
box apps remove wallos radicale adguard tailscale "${IMG_FLAG[@]}" >"$OUT" 2>&1 || { tail -30 "$OUT"; fail "AdGuard cannot be taken out"; }
grep -qxF COMPOSE_PROFILES=paperless,actual "$BOX/.env" || fail "box apps remove: $(grep COMPOSE_PROFILES "$BOX/.env")"
[ "$(box apps | awk '$2 == "installed" {print $1}' | xargs)" = "paperless actual" ] || fail "box apps: $(box apps)"
grep -q 'AdGuard is taken out' "$OUT" || fail "no warning when AdGuard is taken out"
[ -z "$(ss -Hlnu "src $IP and sport = :53")" ] || fail "port 53 still open without AdGuard"
ok "AdGuard: resolves, blocks advertising, protected by a password; a warning when it is taken out"
echo supprimer | box uninstall --purge >/dev/null
if [ ! -f "$NAS/photos.txt" ] || [ -e "$NAS/hearthold-box" ]; then fail "purge of a subfolder box"; fi
ok "a non-empty --data-dir gets a subfolder, left clean by purge"
echo "all good"
