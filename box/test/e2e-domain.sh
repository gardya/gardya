#!/usr/bin/env bash
# End-to-end test of a box with a domain, run by CI on a fresh machine (as root):
#   box/test/e2e-domain.sh IMAGE      (a local build of Hearthold, e.g. hearthold:ci)
# Certificates come from Pebble, the test server of Let's Encrypt, standing at a public address (TEST-NET-3) as the real one
# does. It cannot use port 443 for its checks: port 80 alone must be enough, as docs/box.md says.
set -euo pipefail
export BOX_MESSAGES=en; systemctl set-environment BOX_MESSAGES=en 2>/dev/null || true   # messages are read here in English, whatever --lang
IMAGE=${1:?Hearthold image to test, e.g. hearthold:ci}
HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
BOX=/opt/hearthold-box; DOMAIN=maison.example.org
PEBBLE=ghcr.io/letsencrypt/pebble:latest@sha256:0c81f05db371f436c97fb894bd6d2ab8fc9c8e2ce40f8bef8a8e15941bcd75ef
PEBBLE_DNS=ghcr.io/letsencrypt/pebble-challtestsrv:latest@sha256:0152c8cb506e2ecba2900ed47d23932e27e3e6575a7d2c8ef93c7719ee3dea4c
CADDY_OUT=203.0.113.10; PEBBLE_IP=203.0.113.20
T=$(mktemp -d); chmod 755 "$T"
fail() { echo "FAIL: $*" >&2; [ ! -f "$T/out" ] || grep -vE '^ (Container|Image|Network) ' "$T/out" | tail -n 40 >&2; docker logs --tail 30 "$(caddy_id)" >&2 || true; exit 1; }
ok() { echo "ok - $*"; }
caddy_id() { docker ps -q --filter label=com.docker.compose.project=hearthold-box --filter label=com.docker.compose.service=caddy; }

"$HERE/install.sh" --yes --lang fr --apps radicale,wallos --hearthold-image "$IMAGE" >"$T/out" 2>&1 || fail "installation"
# shellcheck disable=SC1091
. "$BOX/state.env"
IP=$(sed -n 's/^BOX_IP=//p' "$BOX/.env")
cp "$BOX/home/hearthold-box-root.crt" "$T/local.crt"
ADMIN=$(cat "$BOX/secrets/paperless_admin_password"); CALPW=$(cat "$BOX/secrets/radicale_family_password")
printf 'Facture test domaine\n' > "$T/facture.txt"
curl -fsS --cacert "$T/local.crt" -u "admin:$ADMIN" -F "document=@$T/facture.txt" -F title=e2e-domain "https://$IP:8443/api/documents/post_document/" >/dev/null
count() { grep -o '"count":[0-9]*' | cut -d: -f2; }
for _ in $(seq 1 90); do [ "$(curl -fsS --cacert "$T/local.crt" -u "admin:$ADMIN" "https://$IP:8443/api/documents/?title__icontains=e2e-domain" | count)" = 1 ] && break; sleep 2; done
printf 'BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//e2e//EN\r\nBEGIN:VEVENT\r\nUID:e2e@hearthold\r\nDTSTAMP:20270101T080000Z\r\nDTSTART:20270101T090000Z\r\nSUMMARY:Domaine e2e\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n' > "$T/e.ics"
curl -fsS --cacert "$T/local.crt" -o /dev/null -u "famille:$CALPW" -X PUT -H 'Content-Type: text/calendar' --data-binary "@$T/e.ics" "https://$IP:8445/famille/famille/e2e.ics"
SECRETS=$(cat "$BOX"/secrets/* | sha256sum)

# The test server, and a DNS that sends every name to Caddy.
docker network create --subnet 203.0.113.0/24 e2e-outside >/dev/null
docker create --name e2e-cp "$PEBBLE" >"$T/out" 2>&1; docker cp e2e-cp:/test/certs/pebble.minica.pem "$T/acme-root.pem" >/dev/null 2>&1; docker rm e2e-cp >/dev/null
cat > "$T/pebble.json" <<'EOT'
{"pebble":{"listenAddress":"0.0.0.0:14000","managementListenAddress":"0.0.0.0:15000","certificate":"test/certs/localhost/cert.pem",
"privateKey":"test/certs/localhost/key.pem","httpPort":80,"tlsPort":5001,"ocspResponderURL":"","externalAccountBindingRequired":false}}
EOT
chmod 644 "$T/pebble.json"
docker run -d --name e2e-dns --network e2e-outside "$PEBBLE_DNS" -defaultIPv4 "$CADDY_OUT" -defaultIPv6 "" -http01 "" -https01 "" -tlsalpn01 "" -doh "" >"$T/out" 2>&1
DNS=$(docker inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}' e2e-dns)
docker run -d --name e2e-pebble --network e2e-outside --ip "$PEBBLE_IP" --network-alias pebble -e PEBBLE_VA_NOSLEEP=1 -v "$T/pebble.json:/c.json:ro" "$PEBBLE" -config /c.json -dnsserver "$DNS:8053" >"$T/out" 2>&1
install -m 644 "$T/acme-root.pem" "$DATA_DIR/caddy/acme-root.pem"
export BOX_ACME_CA=https://pebble:14000/dir

# The box in use moves to the domain.
"$HERE/install.sh" --yes --domain "$DOMAIN" --hearthold-image "$IMAGE" >"$T/out" 2>&1 || fail "--domain on a box in use"
docker network connect --ip "$CADDY_OUT" e2e-outside "$(caddy_id)"; docker restart "$(caddy_id)" >/dev/null
for _ in $(seq 20); do curl -fsSk -o "$T/ca.pem" "https://$PEBBLE_IP:15000/roots/0" 2>/dev/null && break; sleep 1; done
[ -s "$T/ca.pem" ] || fail "no root certificate from the test server"
web() { local host=$1 path=$2; shift 2; curl -sS --cacert "$T/ca.pem" --max-time 15 --resolve "$host:443:$IP" --resolve "$host:80:$IP" "$@" "https://$host$path"; }
NAMES="$DOMAIN paperless.$DOMAIN hearthold.$DOMAIN cal.$DOMAIN subs.$DOMAIN"
for n in $NAMES; do
  for _ in $(seq 30); do web "$n" / -o /dev/null 2>/dev/null && break; sleep 2; done
  web "$n" / -o /dev/null || fail "$n: no valid certificate"
done
ok "certificates obtained through port 80 for every name"

data_there() {
  [ "$(web "paperless.$DOMAIN" '/api/documents/?title__icontains=e2e-domain' -u "admin:$ADMIN" | count)" = 1 ] || fail "$1: the paper is lost"
  web "cal.$DOMAIN" /famille/famille/e2e.ics -u "famille:$CALPW" | grep -q 'Domaine e2e' || fail "$1: the event is lost"
  [ "$(cat "$BOX"/secrets/* | sha256sum)" = "$SECRETS" ] || fail "$1: secrets changed"
}
data_there "move to a domain"
# As a browser signs in: Paperless refuses the form when it does not know its own address.
web "paperless.$DOMAIN" /accounts/login/ -c "$T/jar" -o "$T/login.html"
token=$(sed -n 's/.*name="csrfmiddlewaretoken" value="\([^"]*\)".*/\1/p' "$T/login.html" | head -n 1)
code=$(web "paperless.$DOMAIN" /accounts/login/ -b "$T/jar" -o /dev/null -w '%{http_code}' -e "https://paperless.$DOMAIN/accounts/login/" -H "Origin: https://paperless.$DOMAIN" \
  --data-urlencode "csrfmiddlewaretoken=$token" --data-urlencode "login=admin" --data-urlencode "password=$ADMIN")
[ "$code" = 302 ] || fail "nobody can sign in to Paperless under the domain ($code)"
code=$(web "subs.$DOMAIN" /login.php -o /dev/null -w '%{http_code}' --data-urlencode "username=famille" --data-urlencode "password=$(cat "$BOX/secrets/wallos_password")")
[ "$code" = 302 ] || fail "Wallos under the domain ($code)"
code=$(web "hearthold.$DOMAIN" /mcp -o /dev/null -w '%{http_code}' -H "Authorization: Bearer $(cat "$BOX/secrets/hearthold_token")" -H 'Content-Type: application/json' -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}')
[ "$code" = 200 ] || fail "Hearthold under the domain ($code)"
web "$DOMAIN" / | grep -q "https://paperless.$DOMAIN" || fail "the home page does not give the new addresses"
web "$DOMAIN" / | grep -q 'hearthold-box-root.crt' && fail "the home page still offers the local certificate"
CFG="$BOX/hearthold/config/hearthold.json"
grep -q "https://paperless.$DOMAIN" "$CFG" || fail "Hearthold keeps giving links to the local address"
grep -q "https://$IP" "$CFG" && fail "a local address is left in the configuration of Hearthold"
curl -sk -o /dev/null --max-time 5 "https://$IP:8443/" && fail "the addresses by port still answer"
st=$(box status 2>&1 || true); echo "$st" | grep -q "https://paperless.$DOMAIN" || fail "box status: $st"
ok "a box in use moves to a domain: same data, same passwords, people can sign in"

# Local network only, even with a domain. (A name that points to a public address does not change the source of a request.)
from_outside() { docker run --rm --network e2e-outside curlimages/curl:8.11.1 -sk -o /dev/null -w '%{http_code}' --max-time 10 --resolve "paperless.$DOMAIN:443:$CADDY_OUT" --resolve "paperless.$DOMAIN:80:$CADDY_OUT" "$1" 2>/dev/null || true; }
out=$(from_outside "https://paperless.$DOMAIN/api/"); [ "$out" = 000 ] || fail "Paperless answers a client outside the local network ($out)"
out=$(from_outside "http://paperless.$DOMAIN/api/"); [ "$out" = 308 ] || fail "port 80 does more than redirect ($out)"
ok "outside the local network: port 80 redirects, nothing else answers"

# Run again without options, then box update: same domain, same certificates (not asked again: Let's Encrypt limits them).
serial() { echo | openssl s_client -connect "$IP:443" -servername "paperless.$DOMAIN" 2>/dev/null | openssl x509 -noout -serial; }
S1=$(serial); [ -n "$S1" ] || fail "no certificate to read"
"$HERE/install.sh" --yes --hearthold-image "$IMAGE" >"$T/out" 2>&1 || fail "run again"
[ "$(serial)" = "$S1" ] || fail "run again: another certificate"
V=90.0.0-alpha.1; D="hearthold-box-$V"
"$HERE/scripts/bundle.sh" "$V" "ghcr.io/hearthold-app/hearthold:$V@sha256:$(printf '0%.0s' $(seq 64))" "$T" >/dev/null
tar -xzf "$T/$D.tar.gz" -C "$T"; sed -i "s|^HEARTHOLD .*|HEARTHOLD  $IMAGE  # test|" "$T/$D/versions.lock"; tar -C "$T" -czf "$T/$D.tar.gz" "$D"
box update --yes --unsigned --archive "$T/$D.tar.gz" >"$T/out" 2>&1 || fail "box update with a domain"
grep -qx "BOX_VERSION=$V" "$BOX/state.env" || fail "box update with a domain: version"
[ "$(serial)" = "$S1" ] || fail "box update: another certificate"
data_there "box update"
ok "run again and box update: domain and certificates kept"

# And back: the certificate installed on the phones before is still the right one.
"$HERE/install.sh" --yes --domain none --hearthold-image "$IMAGE" >"$T/out" 2>&1 || fail "--domain none"
[ "$(curl -fsS --cacert "$T/local.crt" -u "admin:$ADMIN" "https://$IP:8443/api/documents/?title__icontains=e2e-domain" | count)" = 1 ] || fail "back without a domain"
grep -q "$DOMAIN" "$CFG" && fail "back without a domain: Hearthold keeps giving links to it"
ok "--domain none: back to the local address, with the same local certificate"
docker rm -f e2e-pebble e2e-dns >/dev/null; docker network rm e2e-outside >/dev/null 2>&1 || true
rm -rf "$T"
echo "all good"
