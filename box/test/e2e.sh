#!/usr/bin/env bash
# End-to-end test of a real installation, run by CI on a fresh machine (as root):
#   box/test/e2e.sh IMAGE
# Installs, checks what a family would use, re-installs (idempotent), uninstalls (data kept), re-installs.
set -euo pipefail
IMAGE=${1:?Hearthold image to test, e.g. hearthold:ci}
HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
BOX=/opt/hearthold-box
fail() { echo "FAIL: $*" >&2; docker compose --project-directory "$BOX" -f "$BOX/compose.yaml" --env-file "$BOX/.env" logs --tail 60 >&2 || true; exit 1; }
ok() { echo "ok - $*"; }

"$HERE/install.sh" --yes --lang fr --hearthold-image "$IMAGE"
# shellcheck disable=SC1091
. "$BOX/state.env"
IP=$(sed -n 's/^BOX_IP=//p' "$BOX/.env")
CA=(--cacert "$BOX/home/hearthold-box-root.crt")

# Secrets: files in mode 600, never in the logs of the installation.
[ "$(stat -c %a "$BOX/secrets")" = 700 ] || fail "secrets directory not 700"
for f in "$BOX"/secrets/*; do [ "$(stat -c %a "$f")" = 600 ] || fail "$f not 600"; done
ok "secrets in 600"

# Home page over HTTPS with the box's own authority.
curl -fsS "${CA[@]}" "https://$IP/" | grep -q 'Paperless' || fail "home page"
curl -fsS "${CA[@]}" -o /dev/null "https://$IP/hearthold-box-root.crt" || fail "root certificate on the home page"
ok "home page and certificate"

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

box status | grep -q '^paperless .*healthy' || fail "box status"
ok "box status"

# Re-run: same secrets, configuration kept.
sum() { cat "$BOX"/secrets/* "$BOX/hearthold/config/privacy.json" | sha256sum; }
before=$(sum)
"$HERE/install.sh" --yes --lang fr --hearthold-image "$IMAGE" >/dev/null
[ "$(sum)" = "$before" ] || fail "re-install changed secrets or configuration"
ok "re-install is idempotent"

# Uninstall keeps the data; installing again finds it (same admin password still works).
box uninstall
[ -d "$DATA_DIR/paperless/media" ] || fail "data deleted by uninstall"
[ -z "$(docker ps -q --filter label=com.docker.compose.project=hearthold-box)" ] || fail "containers left"
"$HERE/install.sh" --yes --lang fr --hearthold-image "$IMAGE" >/dev/null
ADMIN=$(cat "$BOX/secrets/paperless_admin_password")
code=$(curl -s "${CA[@]}" -o /dev/null -w '%{http_code}' -X POST -H 'Content-Type: application/json' -d "{\"username\":\"admin\",\"password\":\"$ADMIN\"}" "https://$IP:8443/api/token/")
[ "$code" = 200 ] || fail "admin login after re-install ($code)"
ok "uninstall keeps the data, re-install finds it"
echo "all good"
