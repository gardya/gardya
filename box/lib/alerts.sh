#!/usr/bin/env bash
# box check, box alerts: what is wrong with the box, told on its home page and, if wanted, by a message on the phone.
#   alerts.sh check | on [--to ADDRESS] [--phones] | off | test | watch | timer       (called by « box », as root; « watch » by the timer)
# Messages name applications and folders of the box only: never a paper, a person nor an amount. They are sent by the machine
# itself, not by a container: Docker may be what is broken. The phones of the household (--phones) are the exception, told as such.
set -euo pipefail
umask 077
BOX_DIR=${BOX_DIR:-/opt/hearthold-box}
TARGET="$BOX_DIR/secrets/alert_url"    # a secret: whoever has it can post there
PHONES="$BOX_DIR/alerts.phones"        # there when the phones connected to the box are told too
STATE="$BOX_DIR/alerts.state"          # « seen KEY » at the last watch, « sent KEY » already told
UNIT=/etc/systemd/system/hearthold-box-alerts

# shellcheck source=box/lib/i18n.sh
. "${BASH_SOURCE[0]%/*}/i18n.sh"; load_lang "$(sed -n 's/^BOX_LANG=//p' "$BOX_DIR/state.env" 2>/dev/null || true)"
problem() { printf '%s|' "$1"; shift; say "$@"; }    # KEY TEXT [VALUES…]
# Everything has a time limit: a check that hangs would be a silence taken for good news.
compose() { timeout 60 docker compose --project-directory "$BOX_DIR" -f "$BOX_DIR/compose.yaml" --env-file "$BOX_DIR/.env" "$@"; }
setting() { sed -n "s/^$1=//p" "$BOX_DIR/.env" | head -n 1; }

[ "$(id -u)" = 0 ] || die 'run it as root: sudo box %s' "${BOX_COMMAND:-alerts}"
[ -f "$BOX_DIR/state.env" ] || die 'no box in %s' "$BOX_DIR"
# shellcheck disable=SC1091
. "$BOX_DIR/state.env"

# One problem a line: KEY|text. The key tells the same problem from one time to the next.
low_disk() { # KEY FOLDER: less than 5 GB, or less than 10 % and 50 GB
  local free total
  read -r total free < <(timeout 20 df -Pm "$2" 2>/dev/null | awk 'NR == 2 {print $2, $4}') || return 0
  if [ "$free" -lt 5120 ] || { [ "$free" -lt 51200 ] && [ $((free * 10)) -lt "$total" ]; }; then
    problem "$1" 'the disk of %s is almost full: %s GB free' "$2" $((free / 1024))
  fi
}
problems() {
  local svc services all line last age when rc root ip
  if ! timeout 20 test -e "$DATA_DIR/.hearthold-box"; then problem data 'the data of the box is not in %s: is its disk connected?' "$DATA_DIR"; else low_disk disk "$DATA_DIR"; fi
  if ! root=$(timeout 60 docker info -f '{{.DockerRootDir}}' 2>/dev/null); then
    problem docker 'Docker does not answer: nothing of the box works'
  else
    if [ -d "$root" ] && [ "$(stat -c %d "$root")" != "$(timeout 20 stat -c %d "$DATA_DIR" 2>/dev/null)" ]; then low_disk system "$root"; fi
    # Not being able to look is a problem too, never « all is well ».
    if ! services=$(compose config --services 2>/dev/null) || [ -z "$services" ]; then problem config 'the settings of the box cannot be read: sudo box setup'
    elif ! all=$(compose ps -a --format '{{.Service}}|{{.State}}|{{.Health}}' 2>/dev/null); then problem docker 'Docker does not answer: the applications cannot be checked'
    elif [ -z "$all" ] && [ -e "$BOX_DIR/stopped" ]; then :    # « box down »: wanted
    else
      for svc in $services; do
        line=$(printf '%s\n' "$all" | grep -m1 "^$svc|" || true)
        case "$line" in "$svc|running|"|"$svc|running|healthy"|"$svc|running|starting") ;; *) problem "app-$svc" '%s does not work: box logs %s' "$svc" "$svc" ;; esac
      done
    fi
  fi
  ip=$(setting BOX_IP)
  if [ -n "$ip" ] && ! ip -4 -o addr show 2>/dev/null | awk '{sub(/\/.*/, "", $4); print $4}' | grep -xF -- "$ip" >/dev/null; then
    problem address 'the address of the machine has changed, it was %s: box status says what to do' "$ip"
  fi
  if [ -s "$BOX_DIR/backup.env" ]; then
    last=$(cat "$BOX_DIR/backup.last" 2>/dev/null) || true
    case "$last" in ''|*[!0-9]*) last=$(stat -c %Y "$BOX_DIR/backup.env") ;; esac
    age=$((($(date +%s) - last) / 86400))
    if [ "$age" -gt 2 ]; then problem backup 'no backup for %s days: sudo box backup, to see why' "$age"
    else   # backups are made, but the weekly check does not pass: they may be impossible to read back
      last=$(cat "$BOX_DIR/backup.checked" 2>/dev/null) || true
      case "$last" in ''|*[!0-9]*) last=$(stat -c %Y "$BOX_DIR/backup.env") ;; esac
      age=$((($(date +%s) - last) / 86400))
      [ "$age" -le 9 ] || problem backup_check 'the backups could not be checked for %s days, they may be damaged: sudo box backup, to see why' "$age"
    fi
  fi
  if [ -s "$BOX_DIR/.update/phase" ]; then problem update 'an update was interrupted: sudo box update'
  elif [ -f /etc/systemd/system/hearthold-box-update.timer ] && read -r when rc 2>/dev/null < "$BOX_DIR/.update/auto.last" && [ "$rc" != 0 ]; then
    if [ "$rc" = 75 ]; then problem update 'for more than a week, the box could not look for a new version: is it connected to the Internet?'
    else problem update 'the automatic update of %s did not work: box status' "$(date -d "@$when" '+%Y-%m-%d')"; fi
  fi
}

# The address goes through a file descriptor, never on the command line, where any user of the machine would read it.
post() { # TEXT [FILE HOLDING THE ADDRESS]
  local url json
  url=$(cat "${2:-$TARGET}")
  case "$url" in
    https://discord.com/api/webhooks/*|https://discordapp.com/api/webhooks/*)
      json=$(printf '%s' "$1" | sed -e 's/[\\"]/\\&/g' -e 's/[[:cntrl:]]/ /g' | sed -e ':a' -e 'N' -e '$!ba' -e 's/\n/\\n/g')
      curl -fsS --max-time 20 --proto '=https' -o /dev/null -H 'Content-Type: application/json' \
        --data-binary "{\"content\":\"**Hearthold box**\\n$json\",\"allowed_mentions\":{\"parse\":[]}}" --config - <<< "url = \"$url\"" ;;
    *) curl -fsS --max-time 20 --proto '=http,https' -o /dev/null -H 'Title: Hearthold box' -H 'Tags: warning' --data-binary "$1" --config - <<< "url = \"$url\"" ;;
  esac
}

# Through Hearthold, to the phones that said yes to notifications. Fails when none could be told.
post_phones() { printf '%s' "$1" | compose exec -T hearthold node /app/src/cli.mjs home alert --config /config/hearthold.json >/dev/null; }
# Both ways when both are wanted. One is enough: the household knows. None: a failure, and the caller tries again later.
tell() { # TEXT
  local told=1
  if [ -s "$TARGET" ] && post "$1"; then told=0; fi
  if [ -e "$PHONES" ] && post_phones "$1"; then told=0; fi
  return "$told"
}
wanted() { [ -s "$TARGET" ] || [ -e "$PHONES" ]; }

local_address() { # plain http is for the home only
  case "${1#http://}" in localhost[:/]*|127.*|10.*|192.168.*|172.1[6-9].*|172.2[0-9].*|172.3[01].*) return 0 ;; *) return 1 ;; esac
}
turn_on() {
  local url="" phones=0
  while [ $# -gt 0 ]; do
    case "$1" in --to) url=${2:?}; shift ;; --phones) phones=1 ;; *) say 'box alerts on [--to ADDRESS] [--phones] | off | test' >&2; exit 2 ;; esac; shift
  done
  if [ "$phones" = 1 ] && [ -z "$url" ]; then
    if ! post_phones "$(t 'Alerts are on: a message will come here if the box has a problem.')"; then
      die 'no phone could be told, nothing was changed. On a phone of the household: House, then « Turn on for this device », and again: sudo box alerts on --phones'
    fi
    : > "$PHONES"; rm -f -- "$STATE"; timer
    say 'Alerts are on: a test message was just sent to the phones (within an hour or two in the Android application). The box is checked every 15 minutes.'
    [ -s "$TARGET" ] || say 'If Docker or Hearthold is what stops, this way stops too. To be told then as well, add ntfy or Discord: sudo box alerts on --to ADDRESS'
    return
  fi
  if [ -n "$url" ]; then :
  elif [ -t 0 ]; then
    say 'Address to send to: an ntfy topic (https://ntfy.sh/a-long-name-nobody-can-guess) or a Discord webhook.'
    read -r -s -p "$(t "Address (not shown): ")" url || url=""; say ''
  else die 'give the address: box alerts on --to ADDRESS'; fi
  case "$url" in *[\"\\[:space:]]*) die 'this address holds characters that are not accepted' ;; esac
  case "$url" in https://?*/?*) ;; http://?*/?*) local_address "$url" || die 'plain http is for the home network only: use https' ;; *) die 'an address like https://ntfy.sh/your-topic is expected' ;; esac
  install -m 600 /dev/null "$TARGET.new"   # not left to umask: a folder with default ACLs ignores it
  printf '%s' "$url" > "$TARGET.new"
  # Tried first: an address that does not work must not replace one that does.
  if ! post "$(t 'Alerts are on: a message will come here if the box has a problem.')" "$TARGET.new"; then rm -f -- "$TARGET.new"; die 'the message could not be sent: nothing was changed'; fi
  mv -- "$TARGET.new" "$TARGET"; rm -f -- "$STATE"
  timer
  # After the address: when it does not work, the phones must not have been told that all is set.
  if [ "$phones" = 1 ]; then
    if post_phones "$(t 'Alerts are on: a message will come here if the box has a problem.')"; then : > "$PHONES"
    else die 'Alerts are on at this address, but no phone could be told. On a phone of the household: House, then « Turn on for this device », then: sudo box alerts on --phones'; fi
  fi
  say 'Alerts are on: a test message was just sent. The box is checked every 15 minutes.'
  say 'If the whole machine stops, nothing can tell you: only a check from another machine would.'
}
timer() {
  [ -d /run/systemd/system ] || die 'no systemd here: run « box check » yourself'
  printf '[Unit]\nDescription=Check of the Hearthold box\nAfter=docker.service network-online.target\nWants=network-online.target\nConditionPathExists=%s/lib/alerts.sh\n[Service]\nType=oneshot\nEnvironment=BOX_DIR=%s\nExecStart=/usr/local/bin/box alerts watch\nTimeoutStartSec=5min\n' "$BOX_DIR" "$BOX_DIR" > "$UNIT.service"
  printf '[Unit]\nDescription=Check of the Hearthold box, every 15 minutes\n[Timer]\nOnBootSec=5min\nOnUnitActiveSec=15min\n[Install]\nWantedBy=timers.target\n' > "$UNIT.timer"
  chmod 644 "$UNIT.service" "$UNIT.timer"
  systemctl daemon-reload
  systemctl enable --now "${UNIT##*/}.timer" >/dev/null 2>&1 || die 'could not start the timer (systemctl status %s.timer)' "${UNIT##*/}"
}
turn_off() {
  rm -f -- "$TARGET" "$PHONES" "$STATE"
  say 'Alerts are off. The home page of the box still tells what is wrong.'
}

# What the home page of the box shows. Never on a box open to the Internet: it would tell anyone what is broken.
publish() { # PROBLEMS
  local text json="" out="$BOX_DIR/home/status.json"
  if [ "$(setting BOX_PUBLIC)" != 0 ]; then rm -f -- "$out"; return 0; fi
  while IFS='|' read -r _ text; do
    [ -n "$text" ] || continue
    text=$(printf '%s' "$text" | sed -e 's/[\\"]/\\&/g' -e 's/[[:cntrl:]]/ /g')
    json="$json${json:+,}\"$text\""
  done <<< "$1"
  printf '{"checked":%s,"problems":[%s]}\n' "$(date +%s)" "$json" > "$out.new" && chmod 644 "$out.new" && mv -- "$out.new" "$out"
}

# Told once, when seen twice in a row (15 minutes): an application that restarts is not a problem. Then once more, when all is well.
watch() {
  local now key text new="" lines="" was=""
  exec 9> /run/hearthold-box.lock
  flock -n 9 || { say 'another command is working on the box: nothing checked'; exit 0; }
  flock -u 9; exec 9>&-    # an installation must not wait for this
  now=$(problems)
  publish "$now" || say 'the home page could not be updated' >&2    # a full disk must not stop the message
  wanted || return 0
  touch "$STATE"
  : > "$STATE.new"
  while IFS='|' read -r key text; do
    [ -n "$key" ] || continue
    printf 'seen %s\n' "$key" >> "$STATE.new"
    if grep -qxF -- "sent $key" "$STATE"; then printf 'sent %s\n' "$key" >> "$STATE.new"
    elif grep -qxF -- "seen $key" "$STATE"; then new="$new $key"; lines="$lines- $text"$'\n'; fi
  done <<< "$now"
  if grep -q '^sent ' "$STATE"; then was=1; fi
  if [ -n "$lines" ]; then tell "${lines%$'\n'}"; for key in $new; do printf 'sent %s\n' "$key" >> "$STATE.new"; done
  elif [ -n "$was" ] && [ -z "$now" ]; then tell "$(t 'All is well again.')"; fi
  # Something was told and all is not well yet: « all is well » is still due.
  if [ -n "$now" ] && [ -n "$was$lines" ]; then printf 'sent open\n' >> "$STATE.new"; fi
  mv -- "$STATE.new" "$STATE"    # only after a message that went out: otherwise it is tried again
}

case "${1:-}" in
  check) p=$(problems); publish "$p" || true; if [ -z "$p" ]; then say 'All is well.'; else printf '%s\n' "$p" | cut -d'|' -f2-; exit 1; fi ;;
  on) shift; turn_on "$@" ;;
  off) turn_off ;;
  test) wanted || die 'alerts are off: sudo box alerts on'; tell "$(t 'Test: alerts work.')" || die 'the message could not be sent'; say 'Sent.' ;;
  watch) watch ;;
  timer) timer ;;
  *) say 'box alerts on [--to ADDRESS] [--phones] | off | test' >&2; exit 2 ;;
esac
