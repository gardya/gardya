# Before you start

[En français](avant-de-commencer.md)

This page takes you from an old PC to a machine ready for the box, without knowing anything about Linux. Allow **one to two hours** the first time, mostly waiting. If you already have a machine with Debian or Ubuntu, go to [step 4](#4-connect-from-your-computer).

> ⚠️ **Step 3 erases the whole disk of the machine you choose**: Windows, photos, documents. Take a machine that is no longer used, and copy elsewhere what you want to keep.

## 1. What you need

- **A spare machine**, 64-bit (nearly every PC since 2010): 3 GB of memory, or **8 GB and a processor from about 2012 or later to keep your photos too**. It will stay on.
- A **network cable** between it and your router. Simpler and safer than Wi-Fi.
- A screen and a keyboard, for the installation only.
- A USB stick of 2 GB or more. **It will be erased too.**
- Your usual computer.
- To ask for help: a GitHub account, free ([create one](https://github.com/signup)). Your messages there are public.

## 2. Prepare the USB stick (15 minutes)

On your usual computer:

1. Download Debian: [debian.org/distrib/netinst](https://www.debian.org/distrib/netinst), link **amd64** (a single file, less than 1 GB).
2. Install [Rufus](https://rufus.ie/en/) (Windows) or [balenaEtcher](https://etcher.balena.io/) (Windows, Mac).
3. Plug in the stick, choose the Debian file, check that **the stick** is the one selected, then start.

## 3. Install Debian (20 to 40 minutes)

Plug the stick, the network cable, the screen and the keyboard into the machine, then switch it on while pressing the boot menu key several times (often F12, F11, F9 or Esc) and choose the stick.

Choose "Install", your language and your country. For nearly everything else, the answer offered is fine. Mind four screens:

| Screen | What to answer |
|---|---|
| **Root password** | **Leave it empty**, twice. Otherwise the command `sudo`, used everywhere afterwards, is not installed. |
| User name and password | A short name without accents (`camille`) and a good password. **Write both down.** |
| Partition disks | "Guided - use entire disk", then "All files in one partition". **This is where the disk is erased**, when you answer "Yes" to the last question. |
| Software selection | **Untick** the desktop environment, **tick "SSH server"** (space bar), keep "standard system utilities". |

At the end, take the stick out. The machine restarts on a black screen that asks for `login:`. This is expected: there is no desktop.

Type your name, then your password (**nothing shows while you type it**), then:

```sh
hostname -I
```

Write down the first group of numbers, such as `192.168.1.23`. It is the address of the machine.

## 4. Connect from your computer

You can now unplug the screen and the keyboard, and do everything from your usual computer, on the same network. You can then copy and paste too.

- **Windows 10 or 11**: Start menu, type `powershell`, open "Windows PowerShell".
- **Mac**: open the Terminal application.

Type, with your name and the address you wrote down:

```sh
ssh camille@192.168.1.23
```

The first time, answer `yes` to the question about the "authenticity" of the machine, then give your password. The line now starts with `camille@…`: **what you type in this window runs on the machine of the box**. `exit` to leave it.

To paste in the window: right click on Windows, Cmd + V on a Mac.

If the connection is refused or never answers: check the address, that both machines are on the same network, and that "SSH server" was ticked. To add it afterwards, on the machine: `sudo apt install -y openssh-server`.

## 5. One last tool

```sh
sudo apt update
sudo apt install -y curl
```

`sudo` means "as administrator" and asks for **your** password.

## 6. Install the box

Still in that window, follow ["Install" in box.en.md](box.en.md#install).

**How long?** The installation downloads about **3.5 GB** with the photos, 2.3 GB without. That is roughly 5 minutes of download at 100 Mbit/s and 45 minutes at 10 Mbit/s, then a few minutes to start, more on an old machine. The screen may stay still for a long time: it is not stuck.

## 7. Open the box

At the end, the installation shows the address of the home page of the box. Open it from a phone or a computer at home. The browser says that the connection is not private: this is normal the first time, choose "Advanced", then continue.

Then follow **"To begin"**, at the top of that page, in order: the certificate, the passwords, a first paper, your phone, the address to reserve, the backup. The `box …` commands are typed in the window of step 4; if one asks for a password, it is the one of step 3.

Do not skip the address to reserve, in the settings of your router: if it changes, nothing answers any more.

*This page follows the documentation of Debian, but no beginner has tried it from start to end yet. If a step stops you, [tell us](https://github.com/hearthold-app/hearthold/issues/new?template=aide-box.yml).*
