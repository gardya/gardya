# shellcheck shell=bash
# Messages of the box, in the language of the household. Sourced by install.sh, box and lib/*.sh.
# The English text is the key: say 'port %s is used' "$p". A text without a translation is shown in English, never lost.
# Values only ever go through %s: a text never holds a variable (test/box-lang.test.mjs refuses it).
# The terminal may be gone (SSH cut): a message that cannot be written must not stop the work.
declare -A FR=()
MSG_LANG=en
load_lang() { # fr|en, or nothing: the language of the system. BOX_MESSAGES wins (tests)
  local table="${BASH_SOURCE[0]%/*}/fr.sh"
  case "${BOX_MESSAGES:-${1:-${LC_ALL:-${LC_MESSAGES:-${LANG:-}}}}}" in fr*) ;; *) MSG_LANG=en; return 0 ;; esac
  # shellcheck source=/dev/null
  if [ -r "$table" ] && . "$table"; then MSG_LANG=fr; fi
}
t() { # TEXT [VALUES…], without an end of line
  local text=$1; shift
  [ "$MSG_LANG" != fr ] || [ -z "$text" ] || text=${FR[$text]:-$text}   # an empty line is no key: bash would stop the script there
  # shellcheck disable=SC2059  # the text is one of ours, never a value
  printf -- "$text" "$@" 2>/dev/null || true
}
say()  { t "$@"; printf '\n' 2>/dev/null || true; }
step() { printf '\n== ' 2>/dev/null || true; say "$@"; }
warn() { { t 'WARNING: '; say "$@"; } >&2; }
die()  { { t 'ERROR: '; say "$@"; } >&2; exit 1; }
