#!/usr/bin/env bash
# box ai: the model behind « Ask the house a question » (docs/ia.md). None by default, and none is suggested.
#   ai.sh [status] | on [--url ADDRESS] [--model NAME] [--key-file FILE] [--at-home] | off       (called by « box », as root)
# The key is read without being shown, or from a file. It goes through standard input and a file of root: never on a command
# line, where any user of the machine and the history of the shell would keep it.
set -euo pipefail
umask 077
BOX_DIR=${BOX_DIR:-/opt/hearthold-box}
KEY="$BOX_DIR/secrets/llm_key"
CONFIG="$BOX_DIR/hearthold/config/hearthold.json"

# shellcheck source=box/lib/i18n.sh
. "${BASH_SOURCE[0]%/*}/i18n.sh"; load_lang "$(sed -n 's/^BOX_LANG=//p' "$BOX_DIR/state.env" 2>/dev/null || true)"
compose() { docker compose --project-directory "$BOX_DIR" -f "$BOX_DIR/compose.yaml" --env-file "$BOX_DIR/.env" "$@"; }
usage() { say 'box ai [on [--url ADDRESS] [--model NAME] [--key-file FILE] [--at-home] | off]' >&2; exit 2; }

[ "$(id -u)" = 0 ] || die 'run it as root: sudo box %s' ai
[ -f "$BOX_DIR/state.env" ] || die 'no box in %s' "$BOX_DIR"

only_one() {
  [ ! -s "$BOX_DIR/.update/phase" ] || die 'an update is under way, or was interrupted. If none is running: sudo box update'
  [ "${BOX_LOCK_HELD:-}" != 1 ] || return 0
  exec 9> /run/hearthold-box.lock
  flock -n 9 || die 'another command is working on the box (installation, backup or update)'
}
wire() { # try | on | off | show: the settings, never the key, go through the environment
  # As the owner of that folder: the container has no capability to write in the folder of another.
  compose run --rm --no-deps -T -e BOX_MESSAGES="$MSG_LANG" --user "$(stat -c %u:%g "$BOX_DIR/hearthold/config")" -v "$BOX_DIR/hearthold:/out" \
    -e BOX_CONFIG=/out/config/hearthold.json -e BOX_AI="$1" -e BOX_AI_URL="${URL:-}" -e BOX_AI_MODEL="${MODEL:-}" -e BOX_AI_HOME="${AT_HOME:-0}" hearthold box-wire ai
}
restart() { compose up -d --wait --no-deps --force-recreate hearthold < /dev/null; }
now() { # of the configuration: NOW_URL, NOW_MODEL, NOW_HOME, empty when there is none
  local all; all=$(wire show < /dev/null) || die 'the settings of Hearthold cannot be read'
  { IFS= read -r NOW_URL; IFS= read -r NOW_MODEL; IFS= read -r NOW_HOME; } <<< "$all"$'\n\n' || true
}

status() {
  now
  if [ -z "$NOW_URL" ]; then say 'No AI: nothing is sent to any model. To choose one: sudo box ai on'; return; fi
  say 'Model: %s, at %s' "$NOW_MODEL" "$NOW_URL"
  if [ -s "$KEY" ]; then say 'Key: kept in %s' "$KEY"; else say 'Key: none'; fi
  if [ "$NOW_HOME" = 1 ]; then say 'At home, as you said: nothing leaves the house.'
  else say 'What leaves: the question and the useful extracts, after the privacy rules.'; fi
}

turn_on() {
  local file="" a="" key="" asked=0
  URL="" MODEL="" AT_HOME=0
  while [ $# -gt 0 ]; do
    case "$1" in
      --url) URL=${2:?}; shift ;; --model) MODEL=${2:?}; shift ;; --key-file) file=${2:?}; shift ;; --at-home) AT_HOME=1 ;;
      --key|--key=*) die 'never the key on a command line: it is asked for, or give --key-file FILE. Consider this one as known: make another' ;;
      *) usage ;;
    esac; shift
  done
  [ -z "$file" ] || [ -r "$file" ] || die 'cannot read %s' "$file"
  if [ -t 0 ]; then asked=1; elif [ -z "$URL" ] || [ -z "$MODEL" ]; then die 'give the address and the model: box ai on --url ADDRESS --model NAME'; fi
  [ -n "$URL$MODEL" ] || say 'Hearthold works without AI, and imposes none. Before choosing: https://github.com/hearthold-app/hearthold/blob/main/docs/ia.en.md'
  [ -n "$URL" ] || read -r -p "$(t 'Address of the service, or of your own machine (it often ends with /v1): ')" URL || URL=""
  case "$URL" in *[@?#[:space:]]*) die 'no key, password, « ? » nor space in the address' ;; http://?*|https://?*) ;; *) die 'an address like https://api.example.com/v1 is expected' ;; esac
  [ -n "$MODEL" ] || read -r -p "$(t 'Name of the model, as the service writes it: ')" MODEL || MODEL=""
  [ -n "$MODEL" ] || die 'nothing chosen. Nothing was changed'
  now
  # The key kept goes to the address it was given for, never to another.
  if [ -n "$file" ]; then key=$(tr -d '\r\n' < "$file")
  elif [ "$asked" = 1 ]; then
    if [ "$URL" = "$NOW_URL" ] && [ -s "$KEY" ]; then read -r -s -p "$(t 'Key (not shown; Enter: the one already kept): ')" key || key=""; [ -n "$key" ] || key=$(cat "$KEY")
    else read -r -s -p "$(t 'Key (not shown; Enter: none, for a model at home): ')" key || key=""; fi
    say ''
  elif [ "$URL" = "$NOW_URL" ] && [ -s "$KEY" ]; then key=$(cat "$KEY"); fi
  if [ "$asked" = 1 ] && [ "$AT_HOME" = 0 ]; then
    a=${URL#*://}; a=${a%%/*}
    case "$a" in 10.*|192.168.*|172.1[6-9].*|172.2[0-9].*|172.3[01].*)
      read -r -p "$(t 'Does the model itself run on this machine of yours, with nothing passed on to a service outside? [y/N] ')" a || a=""
      case "$a" in [yYoO]*) AT_HOME=1 ;; esac ;;
    esac
  fi
  only_one
  say 'Trying it with one very short question…'
  # Tried first: a setting that does not work must not replace one that does.
  printf '%s' "$key" | wire try || die 'nothing was changed'
  prepare "$key" || { leftovers; die 'the settings could not be saved (is the disk full?): nothing was changed'; }
  trap 'put_back' EXIT
  # Never a key next to the address of another service, even if the power goes now: no key at all in between.
  : > "$KEY"
  if ! { wire on < /dev/null && mv -- "$KEY.new" "$KEY" && restart; }; then die 'Hearthold did not start with this setting: it was put back'; fi
  trap - EXIT; leftovers
  say 'The phones of the household can now ask a question. To stop: sudo box ai off'
  [ "$AT_HOME" = 1 ] || say 'What leaves: the question and the useful extracts, after the privacy rules.'
}
# All that needs room on the disk, before anything is changed. A name in « .before » is a whole copy.
prepare() { # KEY
  leftovers
  if [ ! -e "$KEY" ]; then : > "$KEY" && chown --reference="$BOX_DIR/secrets/paperless_chat_ro" "$KEY" || return 1; fi
  cp -a -- "$KEY" "$KEY.new" && chmod 600 "$KEY.new" && printf '%s' "$1" > "$KEY.new" && [ "$(cat "$KEY.new")" = "$1" ] || return 1
  cp -a -- "$KEY" "$KEY.copy" && cmp -s -- "$KEY" "$KEY.copy" && mv -- "$KEY.copy" "$KEY.before" || return 1
  cp -a -- "$CONFIG" "$CONFIG.copy" && cmp -s -- "$CONFIG" "$CONFIG.copy" && mv -- "$CONFIG.copy" "$CONFIG.before"
}
leftovers() { rm -f -- "$KEY.new" "$KEY.copy" "$KEY.before" "$CONFIG.copy" "$CONFIG.before"; }
put_back() { # the same order: no key, the address, its key
  trap - EXIT
  : > "$KEY"
  if mv -- "$CONFIG.before" "$CONFIG"; then mv -- "$KEY.before" "$KEY" || true; fi
  leftovers
  restart || true
}

turn_off() {
  only_one
  wire off < /dev/null || die 'the settings could not be changed'
  # The file stays, empty: Docker wants it. Same owner, same rights.
  : > "$KEY"
  leftovers
  # The copies left by a failed update or by a restore hold it too.
  local data; data=$(sed -n 's/^DATA_DIR=//p' "$BOX_DIR/state.env"); data=${data//\\/}    # written with %q: a space there has a backslash
  find "$BOX_DIR/.update" ${data:+"$data"/.replaced-*} -maxdepth 6 -type f -path '*/secrets/llm_key*' -exec truncate -s 0 {} + 2>/dev/null || true
  restart || die 'Hearthold does not start: box logs hearthold'
  say 'No more AI: the key was erased from the box. Revoke it at the service too.'
}

case "${1:-status}" in
  status) status ;;
  on) shift; turn_on "$@" ;;
  off) turn_off ;;
  *) usage ;;
esac
