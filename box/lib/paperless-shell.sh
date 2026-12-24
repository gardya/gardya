# shellcheck shell=bash
# Given to « bash -c » inside the Paperless container (docker compose exec), with a Python script on its input.
# shellcheck disable=SC2155  # a missing file stops Django just after
export PAPERLESS_SECRET_KEY="$(cat "$PAPERLESS_SECRET_KEY_FILE")" PAPERLESS_DBPASS="$(cat "$PAPERLESS_DBPASS_FILE")" BOX_ADMIN_PASSWORD="$(cat /run/secrets/paperless_admin_password)"
if command -v s6-setuidgid >/dev/null; then
  exec s6-setuidgid paperless python3 manage.py shell
else
  exec setpriv --reuid=paperless --regid=paperless --init-groups python3 manage.py shell
fi
