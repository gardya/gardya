#!/usr/bin/env bash
# « box backup setup » with disks just plugged in, as somebody who knows nothing about disks (as root, on a machine to throw away):
#   box/test/e2e-disk.sh
# The disks are files (loop devices), the only kind looked at here: those of the machine are never offered. No application runs.
set -euo pipefail
export BOX_MESSAGES=en BOX_DISK_TYPES=loop
HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
T=$(mktemp -d); LOOPS=(); DEV=""
export BOX_DIR="$T/box"
fail() { echo "FAIL: $*" >&2; [ ! -f "$T/out" ] || grep -v 'Password of the backups' "$T/out" | tail -n 40 >&2; exit 1; }
ok() { echo "ok - $*"; }
if [ -e /mnt/hearthold-backup ]; then echo "this machine has a disk for backups: not a machine to throw away" >&2; exit 2; fi
cp /etc/fstab "$T/fstab"
clean() {
  local d; for d in /mnt/hearthold-backup /mnt/hearthold-backup-2; do umount "$d" 2>/dev/null || true; rmdir "$d" 2>/dev/null || true; done   # rmdir: never the files of a disk
  cat "$T/fstab" > /etc/fstab; systemctl daemon-reload 2>/dev/null || true
  for d in "${LOOPS[@]}"; do losetup -d "$d" 2>/dev/null || true; done
  [ -e /usr/local/bin/box ] || { systemctl disable --now hearthold-box-backup.timer >/dev/null 2>&1 || true; rm -f /etc/systemd/system/hearthold-box-backup.*; }
  rm -rf -- "$T"
}
trap clean EXIT
plug() { truncate -s "$2" "$T/$1.img"; DEV=$(losetup --find --show -P "$T/$1.img"); LOOPS+=("$DEV"); }
mkdir -p "$BOX_DIR/secrets" "$T/data"; touch "$T/data/.hearthold-box"; cp "$HERE/versions.lock" "$BOX_DIR/"
printf 'DATA_DIR=%s\nAPPS=radicale\nCAL_USER=x\nBOX_LANG=en\n' "$T/data" > "$BOX_DIR/state.env"; : > "$BOX_DIR/.env"
B="$HERE/lib/backup.sh"
printf 'long-password-of-the-test' > "$T/pw"
typed() { # ANSWERS…: typed at a terminal, one after the other
  local a; { for a in "$@"; do sleep 3; printf '%s\n' "$a"; done; sleep 4; } | script -qec "bash '$B' setup --yes --password-file '$T/pw'" /dev/null > "$T/out" 2>&1
}
# The machines of GitHub have a line that findmnt refuses already: only what « box » adds is judged.
mistakes() { { findmnt --verify --tab-file "$1" 2>&1 || true; } | grep -c '\[E\]\|parse error at' || true; }
MISTAKES=$(mistakes "$T/fstab")
fstab_valid() { [ "$(mistakes /etc/fstab)" -le "$MISTAKES" ] || { findmnt --verify >"$T/out" 2>&1 || true; fail "/etc/fstab is not valid"; }; }
fstab_same() { cmp -s "$T/fstab" /etc/fstab || fail "$1: /etc/fstab was changed"; }

printf '\n' | script -qec "bash '$B' setup --yes" /dev/null > "$T/out" 2>&1 || true
grep -q 'No disk ready for the backups' "$T/out" || fail "nothing plugged in: not said"
fstab_same "nothing plugged in"; ok "no disk: said, and asked again"

# A disk from the shop: one exFAT or FAT partition (no tool here to make NTFS). With somebody's file on it.
plug shop 1200M; SHOP=$DEV
if command -v mkfs.exfat >/dev/null; then FS=exfat; mkfs.exfat -n 'My "disk"' "$SHOP" >/dev/null; else FS=ext4; mkfs.ext4 -q -L 'My "disk"' "$SHOP"; fi
mkdir "$T/m"; mount "$SHOP" "$T/m"; echo holidays > "$T/m/photo.txt"; umount "$T/m"
plug crypted 1200M; CRYPTED=$DEV; head -c 1M /dev/urandom | dd of="$CRYPTED" bs=1M conv=notrunc status=none
plug swap 1200M; mkswap -q "$DEV" >/dev/null 2>&1 || mkswap "$DEV" >/dev/null
plug tiny 100M

mount "$SHOP" "$T/m"   # as a desktop does: open now, gone at the next start
typed 1 || fail "the disk from the shop is refused"
grep -q "My \"disk\" » (${SHOP#/dev/}), 1 GB: its files stay" "$T/out" || fail "the disk is not described"
grep -q "(${LOOPS[2]#/dev/}), 1 GB: cannot be used as it is (swap)" "$T/out" || fail "the swap is not set aside"
grep -q "${DEV#/dev/}" "$T/out" && fail "a tiny disk is offered"
[ "$(cat /mnt/hearthold-backup/photo.txt)" = holidays ] || fail "the file of the household is gone"
umount "$T/m"
findmnt -no OPTIONS /mnt/hearthold-backup | grep noexec | grep nosuid | grep -q nodev || fail "programs of the disk can run"
[ -f /mnt/hearthold-backup/hearthold/config ] || fail "no backup folder on the disk"
grep -q "^UUID=$(blkid -p -s UUID -o value "$SHOP") /mnt/hearthold-backup $FS .*nofail" /etc/fstab || fail "not opened at the next start"
fstab_valid
grep -q '^BACKUP_MOUNT=/mnt/hearthold-backup$' "$BOX_DIR/backup.env" || fail "the disk is not remembered"
ok "a disk with files ($FS): opened, kept, there at the next start"

# Unplugged, then plugged in again: no command to know.
umount /mnt/hearthold-backup
bash "$B" list >"$T/out" 2>&1 || fail "the disk plugged in again is not opened"
mountpoint -q /mnt/hearthold-backup || fail "the disk plugged in again is not mounted"
ok "plugged in again: opened by itself"

# Something unreadable, and nothing at all: erased only after its name was typed.
before=$(sha256sum "$T/crypted.img"); cp /etc/fstab "$T/fstab2"
n=$(typed 99 >/dev/null 2>&1 || true; sed -n "s/^ *\([0-9]*\)\. .*(${CRYPTED#/dev/}).*nothing on it.*/\1/p" "$T/out" | head -n 1); [ -n "$n" ] || fail "the disk without a file system is not listed"
for a in "" yes "${SHOP#/dev/}"; do typed "$n" "$a" && fail "erased after « $a »"; grep -q 'not confirmed. Nothing was changed' "$T/out" || fail "« $a »: refusal not said"; done
grep -q 'It holds SOMETHING' "$T/out" || fail "nothing said of what the disk holds"
[ "$before" = "$(sha256sum "$T/crypted.img")" ] || fail "a disk was written without a confirmation"
cmp -s "$T/fstab2" /etc/fstab || fail "/etc/fstab was changed without a confirmation"
bash "$B" setup --yes --disk "$CRYPTED" </dev/null >"$T/out" 2>&1 && fail "a disk formatted without a terminal"
[ "$before" = "$(sha256sum "$T/crypted.img")" ] || fail "a disk was written without a terminal"
ok "never erased without its name typed at the terminal"

typed "$n" "${CRYPTED#/dev/}" || fail "the disk is not prepared"
[ "$(blkid -p -s TYPE -o value "$CRYPTED")" = ext4 ] || fail "not formatted"
grep -q '^BACKUP_REPO=/mnt/hearthold-backup-2/hearthold$' "$BOX_DIR/backup.env" || fail "the second disk is not used"
[ "$(cat /mnt/hearthold-backup/photo.txt)" = holidays ] || fail "the first disk was touched"
fstab_valid
ok "an empty disk: prepared once confirmed, the first one stays as it was"


# A new box, the same disks: « box restore » finds the backups by itself, and formats nothing.
umount /mnt/hearthold-backup /mnt/hearthold-backup-2; rmdir /mnt/hearthold-backup /mnt/hearthold-backup-2; cat "$T/fstab" > /etc/fstab
rm -f -- "$BOX_DIR/backup.env" "$BOX_DIR/secrets/backup_password"
plug other 1200M; OTHER=$DEV; mkfs.ext4 -q -L other "$OTHER"; plug blank 1200M
restoring() { local a; { for a in "$@"; do sleep 4; printf '%s\n' "$a"; done; sleep 4; } | script -qec "bash '$B' restore" /dev/null > "$T/out" 2>&1; }
line_of() { sed -n "s/^ *\([0-9]*\)\. .*(${1#/dev/}).*/\1/p" "$T/out" | head -n 1; }
restoring 99 || true
grep -q "(${DEV#/dev/}), 1 GB: no backup on it" "$T/out" || fail "an empty disk is offered to restore from"
grep -q 'prepared after you confirm' "$T/out" && fail "a disk may be formatted while restoring"
o=$(line_of "$OTHER"); s=$(line_of "$SHOP")
restoring "$o" "$s" 'not the password' ' LONG-password-of-the-test ' "$(cat "$T/pw")" || true
grep -q 'No backup of a box there. Another disk?' "$T/out" || fail "a disk without backups is accepted"
grep -c 'This is not their password' "$T/out" | grep -qx 2 || fail "a wrong password is not asked again"
grep -q 'no such backup' "$T/out" || fail "the backups are not opened"   # empty here: e2e-backup.sh restores real ones
[ "$(grep -c 'by « box backup setup »' /etc/fstab)" = 1 ] || fail "/etc/fstab keeps a disk that was not the right one"
[ "$(cat "$BOX_DIR/secrets/backup_password")" = "$(cat "$T/pw")" ] || fail "the password is not kept"
[ -e "$BOX_DIR/backup.waiting" ] || fail "an empty box may be backed up over the good backups"
rc=0; bash "$B" run >"$T/out" 2>&1 || rc=$?   # as « box update » and the night do
if [ "$rc" != 3 ] || ! grep -q 'a restoration was begun' "$T/out"; then fail "a backup during a restoration ($rc)"; fi
[ -z "$(ls -A /mnt/hearthold-backup/hearthold/snapshots)" ] || fail "an empty box became the last backup"
rm -f "$BOX_DIR/backup.env" "$BOX_DIR/secrets/backup_password"; restoring "$s" a b c d e || true
grep -q 'To try again: sudo box restore' "$T/out" || fail "five wrong passwords: not told what to do"
ok "new box: the disk of the backups is found, another one refused, the password asked again"
umount /mnt/hearthold-backup; rm -f "$BOX_DIR/backup.env" "$BOX_DIR/backup.waiting" "$BOX_DIR/secrets/backup_password"; cat "$T/fstab" > /etc/fstab; rmdir /mnt/hearthold-backup

# A password made by the box, written on paper, typed back as people do.
mkdir "$T/other"; mount "$OTHER" "$T/other"
{ sleep 4; } | script -qec "bash '$B' setup --to '$T/other/b'" /dev/null > "$T/out" 2>&1 || true
P=$(cat "$BOX_DIR/secrets/backup_password"); [[ "$P" =~ ^([a-hjkmnp-z2-9]{5}-){4}[a-hjkmnp-z2-9]{5}$ ]] || fail "the password is hard to copy by hand"
[ ! -e "$BOX_DIR/backup.noted" ] || fail "written down without a confirmation"
{ sleep 2; printf 'zzzz\n'; sleep 1; printf '%s\n' "${P: -4}"; sleep 2; } | script -qec "bash '$B' password" /dev/null > "$T/out" 2>&1 || fail "box backup password"
[ -e "$BOX_DIR/backup.noted" ] || fail "the confirmation is not kept"
rm -f "$BOX_DIR/backup.env" "$BOX_DIR/backup.noted" "$BOX_DIR/secrets/backup_password"
{ sleep 4; printf ' %s \n' "$(tr 'a-z-' 'A-Z ' <<< "$P")"; sleep 4; } | script -qec "bash '$B' setup --to '$T/other/b'" /dev/null > "$T/out" 2>&1 || fail "typed in capitals, with spaces: refused"
[ "$(cat "$BOX_DIR/secrets/backup_password")" = "$P" ] || fail "another password was kept"
umount "$T/other"
ok "password: easy to copy, confirmed once, capitals and spaces accepted"

SYS=$(findmnt -nvo SOURCE -T "$T/data")
# shellcheck disable=SC2016  # for the other shell
if BOX_DISK_TYPES=disk bash -c 'DATA_DIR=$1; BOX_DIR=$1; . "$2/i18n.sh"; . "$2/disk.sh"; find_disks' _ "$T/data" "$HERE/lib" | cut -d$'\037' -f2 | grep -qxF -- "$SYS"; then fail "the disk of the system is offered"; fi
ok "the disk of the system is not offered"
echo "all good"
