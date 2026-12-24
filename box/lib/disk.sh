# shellcheck shell=bash
# Finds a disk for the backups, for somebody who has just plugged one in: no lsblk, mkfs or fstab to know. Sourced by backup.sh.
# The files already on a disk stay. Only a disk where nothing at all is recognised can be formatted, after its name was typed.
DISK_SEP=$'\x1f'
DISK_MIN=1000000000

is_block() { [ -b "$1" ]; }
field() { # LINE NAME: a value of lsblk -P. It writes unusual characters as \xHH; labels come from anybody: no control character is kept
  [[ " $1" =~ \ $2=\"([^\"]*)\" ]] || return 0
  printf '%b' "${BASH_REMATCH[1]}" | tr -d '[:cntrl:]' | sed 's/^ *//; s/ *$//'
}
size_of() { # BYTES
  if [ "$1" -ge 1000000000000 ]; then t '%s TB' "$(awk -v n="$1" 'BEGIN { printf "%.1f", n / 1e12 }')"; else t '%s GB' "$(( ($1 + 500000000) / 1000000000 ))"; fi
}
whole_disks() { lsblk -nrspo PATH,TYPE "$1" 2>/dev/null | awk '$2 == "disk" || $2 == "loop" { print $1 }'; }   # below a partition, LVM, RAID…
system_disks() { # those of the system, of the box and of the swap: never offered
  local m s
  { for m in / /boot /boot/efi /usr /var /home /var/lib/docker "$DATA_DIR" "$BOX_DIR"; do findmnt -nvo SOURCE -T "$m" 2>/dev/null || true; done
    awk 'NR > 1 { print $1 }' /proc/swaps; } | sort -u | while IFS= read -r s; do is_block "$s" || continue; whole_disks "$s"; done
}
system_uuids() { local m; for m in / /home /var /var/lib/docker "$DATA_DIR"; do findmnt -nvo UUID -T "$m" 2>/dev/null || true; done; }   # btrfs over several disks
probe() { blkid -p -s "$1" -o value "$2" 2>/dev/null | tr -d '[:cntrl:]' || true; }
nothing_on() { local rc=0; blkid -p "$1" >/dev/null 2>&1 || rc=$?; [ "$rc" = 2 ]; }   # read from the disk itself, not from what the system remembers

# One line per place: KIND (keep: has a file system; empty; no: why not) DEVICE FILE-SYSTEM SIZE MOUNTED-IN UUID NAME
find_disks() {
  local types=${BOX_DISK_TYPES:-} busy uuids d info line disk path fs size at uuid name said
  if [ -z "$types" ]; then   # a container sees the disks of its host, which are not its own
    if systemd-detect-virt -qc 2>/dev/null; then return 0; fi
    types=disk
  fi
  busy=" $(system_disks | tr '\n' ' ') "; uuids=" $(system_uuids | tr '\n' ' ') "
  emit() { printf '%s\n' "$1$DISK_SEP$path$DISK_SEP$2$DISK_SEP$size$DISK_SEP$at$DISK_SEP$uuid$DISK_SEP$name"; said=1; }
  while read -r d; do
    case "$busy" in *" $d "*) continue ;; esac
    case "$d" in /dev/zram*|/dev/ram*) continue ;; esac
    is_block "$d" || continue
    info=$(lsblk -Ppbo PATH,TYPE,SIZE,RO,FSTYPE,LABEL,UUID,MOUNTPOINT,MODEL "$d" 2>/dev/null) || continue
    disk=${info%%$'\n'*}; said=0
    if [ "$(field "$disk" RO)" != 0 ] || [ "$(field "$disk" SIZE)" -lt "$DISK_MIN" ]; then continue; fi
    while IFS= read -r line; do
      path=$(field "$line" PATH); fs=$(field "$line" FSTYPE); size=$(field "$line" SIZE); at=$(field "$line" MOUNTPOINT); uuid=$(field "$line" UUID)
      name=$(field "$line" LABEL)
      if [ -z "$fs" ]; then   # the system may not have looked at a disk just plugged in
        fs=$(probe TYPE "$path"); uuid=$(probe UUID "$path"); name=$(probe LABEL "$path")
      fi
      name="$(field "$disk" MODEL)${name:+ « $name »}"; name="${name# } (${path#/dev/})"; name=${name# }
      if [ -z "$fs" ] || [ "$size" -lt "$DISK_MIN" ]; then continue; fi
      case "$uuids" in *" ${uuid:-none} "*) continue ;; esac
      case "$fs" in
        ext[234]|xfs|btrfs|vfat|exfat|ntfs) if [[ "$uuid" =~ ^[0-9A-Za-z-]+$ ]]; then emit keep "$fs"; else emit no "$fs"; fi ;;
        *) emit no "$fs" ;;
      esac
    done <<< "$info"
    [ "$said" = 0 ] || continue
    path=$d; size=$(field "$disk" SIZE); at=""; uuid=""; name="$(field "$disk" MODEL) (${d#/dev/})"; name=${name# }
    if [ "$(grep -c . <<< "$info")" = 1 ] && nothing_on "$d"; then emit empty ""; else emit no "?"; fi
  done < <(lsblk -dnrpo PATH,TYPE 2>/dev/null | awk -v types=" $types " 'index(types, " " $2 " ") { print $1 }')
}

ATTACHED=""   # what attach_disk has just added, for detach_disk
detach_disk() {
  [ -n "$ATTACHED" ] || return 0
  umount "$ATTACHED" || return 0
  cp -p /etc/fstab.before-hearthold /etc/fstab; systemctl daemon-reload 2>/dev/null || true
  rmdir "$ATTACHED" 2>/dev/null || true; ATTACHED=""
}
backups_in() { # FOLDER: the backups of a box there, in the folder made by setup or in another
  local c
  { printf '%s\n' "$1/hearthold/config" "$1/config"; find "$1" -maxdepth 3 -type f -name config 2>/dev/null || true; } | while IFS= read -r c; do
    c=${c%/config}; if [ -f "$c/config" ] && [ -d "$c/snapshots" ] && [ -d "$c/keys" ]; then printf '%s\n' "$c"; break; fi
  done || true
}

# Mounted now and at each start (nofail: the box starts without it). Sets PLACE.
attach_disk() { # DEVICE FILE-SYSTEM UUID [WHERE IT IS OPEN NOW]
  local dev=$1 uuid=$3 open=${4:-} at n=1 kind kinds=$2 opts=defaults,nosuid,nodev,noexec,nofail,noatime,x-systemd.device-timeout=15s before=/etc/fstab.before-hearthold f
  at=$(findmnt -snro TARGET -S "UUID=$uuid" 2>/dev/null | head -n 1) || true
  if [ -n "$at" ]; then   # the household has already said where this disk goes
    mount "$at" || die 'the disk could not be opened: see the message above'
    PLACE=$at; return 0
  fi
  at=/mnt/hearthold-backup   # another disk may be there: its backups keep working until this one is ready
  while mountpoint -q "$at" || grep -qE "^[^#]*[[:space:]]${at}[[:space:]]" /etc/fstab || [ -n "$(ls -A "$at" 2>/dev/null)" ]; do n=$((n + 1)); at=/mnt/hearthold-backup-$n; done
  case "$2" in ntfs) kinds="ntfs3 ntfs-3g" ;; esac
  case "$2" in vfat|exfat|ntfs) opts="$opts,uid=0,gid=0,umask=077" ;; esac   # these keep no owner: root only
  mkdir -p "$at"; cp -p /etc/fstab "$before"
  for kind in $kinds; do
    f=$(mktemp /etc/.fstab.XXXXXX); cp -p "$before" "$f"
    [ -z "$(tail -c 1 "$f")" ] || echo >> "$f"
    printf 'UUID=%s %s %s %s 0 0   # disk of the backups, by « box backup setup »\n' "$uuid" "$at" "$kind" "$opts" >> "$f"
    mv -- "$f" /etc/fstab; systemctl daemon-reload 2>/dev/null || true
    if mount "$at" 2>"$at.error"; then
      # The right disk (two copies of a disk have the same number), and one that can be written.
      if [ "$(readlink -f "$(findmnt -nvo SOURCE "$at")")" = "$(readlink -f "$dev")" ] && f=$(mktemp "$at/.hearthold.XXXXXX" 2>/dev/null); then
        rm -f -- "$f" "$at.error"; PLACE=$at; ATTACHED=$at; return 0
      fi
      umount "$at" || true
    fi
    cp -p "$before" /etc/fstab; systemctl daemon-reload 2>/dev/null || true
  done
  cat "$at.error" >&2 || true; rm -f -- "$at.error"; rmdir "$at" 2>/dev/null || true
  if [ -n "$open" ]; then die 'this disk is already open in %s, and cannot be opened a second time. Close it (sudo umount), then try again. Nothing was changed' "$open"; fi
  if [ "$2" = ntfs ]; then die 'this disk cannot be written. If it was used on Windows: plug it in there, then eject it properly (« Safely remove hardware »), and try again. Nothing was changed'; fi
  die 'this disk cannot be written. Nothing was changed'
}

format_disk() { # DEVICE SIZE NAME
  local a dev=$1 start
  [ -t 0 ] || die 'a disk is only formatted by somebody who confirms it at the terminal'
  start=$(set -o pipefail; head -c 4194304 "$dev" 2>/dev/null | tr -d '\0' | wc -c) || die 'this disk cannot be read: it may be damaged. Nothing was changed'
  say '\nThis disk will be ERASED and prepared for the backups:'
  say '  %s, %s' "$3" "$(size_of "$2")"
  if [ "$start" -eq 0 ]; then say '  It looks empty: no file system, and only zeros at its beginning.'
  else say '  It holds SOMETHING that this machine cannot read (an encrypted disk, perhaps). If in doubt, stop here.'; fi
  read -r -p "$(t 'To erase it, type its name, %s (Enter: stop): ' "${dev#/dev/}")" a || a=""
  [ "$a" = "${dev#/dev/}" ] || die 'not confirmed. Nothing was changed'
  # Looked at again: the answer may have taken time, and names change when disks are plugged in.
  find_disks | cut -d"$DISK_SEP" -f1,2,4,7 | grep -qxF "empty$DISK_SEP$dev$DISK_SEP$2$DISK_SEP$3" || die 'this disk has changed meanwhile. Nothing was changed'
  mkfs.ext4 -q -m 0 -L hearthold "$dev" </dev/null || die 'the disk could not be prepared: see the message above'
  udevadm settle 2>/dev/null || true
}

use_disk() { # LINE of find_disks: sets PLACE, the folder for the backups
  local kind dev fs size at uuid name
  IFS=$DISK_SEP read -r kind dev fs size at uuid name <<< "$1"
  if [ "$kind" = empty ]; then
    format_disk "$dev" "$size" "$name"
    fs=ext4; uuid=$(blkid -p -s UUID -o value "$dev"); [ -n "$uuid" ] || die 'the disk could not be prepared: see the message above'
  fi
  # Opened by a desktop (/media/…) or by hand: gone at the next start, so it also gets a place of its own.
  if [ -n "$at" ] && findmnt -snro TARGET -M "$at" >/dev/null 2>&1; then PLACE=$at; else attach_disk "$dev" "$fs" "$uuid" "$at"; fi
  PLACE="${PLACE%/}/hearthold"
}

there_or_again() { # FOLDER: when restoring, the backups must be there
  local found
  [ "${RESTORING:-0}" = 1 ] || return 0
  found=$(backups_in "$1")
  if [ -n "$found" ]; then PLACE=$found; return 0; fi
  say '\nNo backup of a box there. Another disk?'; detach_disk; return 1
}

choose_disk() { # sets PLACE; with RESTORING=1, where backups are: nothing is ever formatted then
  local found line kind dev fs size at uuid name a n offered
  while :; do
    found=$(find_disks); offered=(); n=0
    echo
    if [ -n "$found" ]; then say 'Disks seen by this machine, besides its own:'; fi
    while IFS=$DISK_SEP read -r kind dev fs size at uuid name; do
      [ -n "$kind" ] || continue
      if [ "$kind" = empty ] && [ "${RESTORING:-0}" = 1 ]; then say '  -  %s, %s: no backup on it' "$name" "$(size_of "$size")"; continue; fi
      if [ "$kind" = no ]; then say '  -  %s, %s: cannot be used as it is (%s)' "$name" "$(size_of "$size")" "$fs"; continue; fi
      n=$((n + 1)); offered+=("$kind$DISK_SEP$dev$DISK_SEP$fs$DISK_SEP$size$DISK_SEP$at$DISK_SEP$uuid$DISK_SEP$name")
      if [ "$kind" = empty ]; then say '  %s. %s, %s: nothing on it, it will be prepared after you confirm' "$n" "$name" "$(size_of "$size")"
      elif [ "${RESTORING:-0}" = 1 ]; then say '  %s. %s, %s' "$n" "$name" "$(size_of "$size")"
      else say '  %s. %s, %s: its files stay, the backups get their own folder' "$n" "$name" "$(size_of "$size")"; fi
    done <<< "$found"
    if [ "$n" = 0 ] && [ "${RESTORING:-0}" = 1 ]; then say 'Plug in the disk of the backups, wait ten seconds, then press Enter.'
    elif [ "$n" = 0 ]; then say 'No disk ready for the backups. Plug in a USB disk, wait ten seconds, then press Enter.'
    else say 'Your disk is not there? Plug it in, wait ten seconds, then press Enter.'; fi
    read -r -p "$(t 'Number of the disk (or a folder of another disk, for example /mnt/nas/hearthold): ')" a || die 'nothing chosen. Nothing was changed'
    case "$a" in
      /*) PLACE=$a; if there_or_again "$a"; then return 0; else continue; fi ;;
      ""|*[!0-9]*) continue ;;
    esac
    if [ "${#a}" -gt 3 ] || [ "$((10#$a))" -lt 1 ] || [ "$((10#$a))" -gt "$n" ]; then continue; fi
    line=${offered[$((10#$a - 1))]}
    use_disk "$line"; if there_or_again "${PLACE%/hearthold}"; then return 0; fi
  done
}

# A disk unplugged then plugged in again is not mounted by itself. A disk that is still there is left alone: others may use it.
mount_again() {
  local src
  if [ "${BACKUP_LOCAL:-}" != 1 ] || [ -z "${BACKUP_MOUNT:-}" ] || [ -f "$BACKUP_REPO/config" ]; then return 0; fi
  if src=$(findmnt -nvo SOURCE -M "$BACKUP_MOUNT" 2>/dev/null); then
    case "$src" in /dev/*) if is_block "$src"; then return 0; fi ;; *) return 0 ;; esac
    umount -l "$BACKUP_MOUNT" 2>/dev/null || true
  fi
  mount "$BACKUP_MOUNT" 2>/dev/null || true
}
