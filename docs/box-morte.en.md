# My box is dead

[En français](box-morte.md)

The machine no longer starts, or it is gone. Your papers, photos and calendars are in the backup. You need **three things**:

- the **disk of the backups**;
- the **password of the backups**, written down the day you set them up. Without it nobody can read them, not even us;
- **another machine**, even an old one. Its disk will be erased.

The backup usually dates from the night before the failure. What was added later is not in it.

> If the old machine still starts, do not throw it away or erase its disk before you have found everything.

## 1. Prepare the new machine

Follow [Before you start](avant-de-commencer.en.md), then install the box as you did the first time. **Unplug the disk of the backups while installing Debian**, so that you do not erase it by mistake.

## 2. Put the backup back

Plug in the disk of the backups, then type on the machine:

```sh
sudo box restore
```

1. It shows the disks plugged in. Type the number of yours. It never erases or formats a disk.
2. Type the password of the backups. It is shown as you type, and you have five tries.
3. It gives the date of the backup and the number of papers. If it is yours, type `restaurer`.

With many photos, the copy may take several hours. Do not unplug the disk.

**"The backup holds applications that are not installed here"**: type the command it shows, then `sudo box restore` again.

**Your backups are on a NAS or a remote storage?** See [Back up and restore](box.en.md#back-up-and-restore).

## 3. Back to normal

- **The passwords** are the former ones. To see them again: `sudo box secrets share`.
- **The address** has probably changed. In the settings of your router, give the new machine the address of the old one, then type `sudo box setup`. Otherwise, correct the address on your devices.
- **The phones** that showed the home screen are to be connected again: `sudo box devices add`.
- **The backups** start again by themselves the next night, on the same disk.

Open a few papers and photos to check. If something is missing, [ask for help](https://github.com/hearthold-app/hearthold/issues/new?template=aide-box.yml) before erasing anything. That message is public: put no password or document in it.

## The password is lost?

If the old machine still starts, type `sudo box backup password` on it. Otherwise the backup cannot be read. What remains is what your devices kept: photos on the phones, original papers, synchronised calendars.

**Your box still works?** Now is the time: `sudo box backup password` shows this password. Write it on paper, and keep it somewhere other than next to the box.
