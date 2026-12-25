# The box (preview)

[Version française](box.md)

The box installs the household applications and Hearthold on one machine, already connected to each other, with one command.
It holds Paperless (papers), Radicale (calendars), Actual (budget), Wallos (subscriptions), Vaultwarden (passwords), Immich
(photos) and Hearthold, behind Caddy (HTTPS). `--apps` chooses among `radicale`, `actual`, `wallos`, `vaultwarden`, `immich`
and `adguard` (`--apps actual,wallos`, or `--apps none`); Paperless is always installed. Ad blocking (`adguard`) is installed
only if you ask for it, see "Block ads".

## What you need

Starting from an old PC, or never used Linux? Begin with [Before you start](avant-de-commencer.en.md).

- Debian 12 or later, or Ubuntu 22.04 or later, on amd64 or arm64;
- 3 GB of memory (2 GB at the very least, but it will be slow) and 20 GB free for the data;
- **with photos (Immich): 8 GB of memory** (6 GB at the very least), a processor from about 2012 or later (x86-64-v2, or
  arm64) and room for your photos, plus 10 to 20% for thumbnails and converted videos. Without `--apps`, Immich is left out
  if the machine does not have 8 GB, and the installer says so;
- ports 80 and 443 free on the address of the machine and, without a domain, those of the chosen applications (8443 to 8450,
  see "Addresses"), plus port 53 for AdGuard;
- an address that does not change, because the applications answer on that one only. The installer shows the address and the name
  of the machine at the end: reserve it then in the settings of your router ("static lease" or "DHCP reservation");
- time for the first download: 2.3 GB, or 3.5 GB with the photos: about 10 minutes with fibre, up to an hour with a slow line;
- Docker: if it is missing, the installer offers to install it from Docker's official repository.

## Install

`curl` is missing on a new Debian: the first line installs it.

```sh
sudo apt update && sudo apt install -y curl
curl -fsSL https://raw.githubusercontent.com/hearthold-app/hearthold/main/box/get.sh -o get.sh
sudo bash get.sh
```

This small script installs the **latest published version**, after checking its signature (with a tool of 150 MB, downloaded
for that and removed afterwards). A `git clone` of the repository would give the work in progress,
not tested yet: for development only.

Installation interrupted (Internet cut, window closed)? `sudo bash get.sh` again: it goes on from where it was.

The installer checks the machine before touching anything, then:

1. generates the secrets (database and Paperless administrator passwords, Hearthold token) in `/opt/hearthold-box/secrets`,
   mode 600. They are never displayed during the installation;
2. starts Paperless, creates the administrator `admin` and a **read-only** account, `chat-ro`, the only one Hearthold uses;
3. creates the first document types (in French if the system language is French, otherwise in English; `--lang` to choose)
   and the two deadline fields;
4. adds a rule to Paperless (a "workflow") that lets the read-only account see each new document. Without it, Paperless
   shows a document only to the account that added it. Another rule puts the field "Deadline",
   empty, on each new document, ready to fill in (not wanted? disable it in Paperless, without deleting it);
5. creates the household account in Radicale (`family`, or `famille` in French) with a first calendar, and a `hearthold`
   account that can only read; chooses the password of the Actual server and creates the household account in Wallos
   (otherwise the first visitor would, and would be its administrator). Same for Immich, with a key for Hearthold that can
   only read photos;
6. writes the configuration of Hearthold with `hearthold init`: payslips, bank statements and health papers are refused from
   the start, and so are documents without a type. Hearthold reads the files of Actual and the database of Wallos read-only;
7. shows the addresses.

If the data is on the system disk and less than 100 GB is left, the installer offers the other disks. Put the whole data folder
on the large disk (`--data-dir`), not `immich/library` alone.
`--data-dir` chooses the folder directly. If that folder already holds something else, or if it is a whole disk, the box
creates a `hearthold-box` subfolder in it and never mixes its files with yours. **It takes a disk of the machine
itself, in a Linux format** (ext4, btrfs, xfs): on a network share (NAS) or a Windows disk (NTFS, exFAT), the databases would be
damaged, and the installer refuses. A NAS or a USB disk is fine for `box backup`.

`sudo box setup` runs the installation again, and breaks nothing: the secrets, the data and the configuration of Hearthold already there are kept.
So are the settings (data folder, domain, language, applications, `--public`): give only the option you want to change.
`--local` cancels `--public`, and `--domain none` removes the domain. To change the data folder, move it first: the installer
refuses to start again on an empty folder.
`box apps` shows the applications installed; `sudo box apps add immich` adds one, `sudo box apps remove wallos` stops one (its data
stays).
The household account (`family` or `famille`) keeps its name if you change the language.

The installation, the `box` commands, the home page and the alerts speak the language of the system, English or French. To
change it: `sudo box setup --lang en` or `--lang fr`. The report of `box report`
follows it too; the English name of each line stays there in brackets, for the people who help you.

## Addresses

Without a domain, everything goes through the address of the machine on the local network:

| | Address |
|---|---|
| Home page (links to everything) | `https://<address>` |
| Paperless | `https://<address>:8443` |
| Hearthold (MCP, for the AI assistant: [connect it](clients.en.md)) | `https://<address>:8444/mcp` |
| Calendars (Radicale) | `https://<address>:8445` |
| Budget (Actual) | `https://<address>:8446` |
| Subscriptions (Wallos) | `https://<address>:8447` |
| Photos (Immich) | `https://<address>:8448` |
| Passwords (Vaultwarden) | `https://<address>:8449` |
| Ad blocking (AdGuard Home), if asked for | `https://<address>:8450` |

**The box answers the local network only**: a connection from a public address is cut before it reaches the
applications, even if a port is open on the router. `--public` lifts this limit for all of them but the administration of
AdGuard (with a warning): passwords and tokens are then the only protection of your papers, photos and everything else.

The certificates come from an authority that belongs to the box. The home page offers its root certificate and explains how to
install it once per device (Windows, Android, iPhone and iPad, Mac, Linux), the one you are holding first. Without it, browsers warn that the connection is not
private.

With a domain (`--domain home.example.org`), the addresses become `https://home.example.org`,
`https://paperless.home.example.org`, `https://hearthold.home.example.org/mcp`, `https://cal.…`, `https://budget.…`,
`https://subs.…`, `https://photos.…`, `https://vault.…` and `https://dns.…`, with Let's Encrypt certificates.
These names must point to the box, and port 80 must be reachable from the Internet: **it is used only to obtain the
certificates** (and to redirect to HTTPS). The applications stay limited to the local network, except with `--public`.
Do not open port 443 if you did not choose `--public`: it would be useless.

## Every day

```sh
box status                    # state, address and version of each application
sudo box secrets show paperless    # user name and password of the administrator (the first one: you can change it in Paperless, a new installation leaves it alone)
sudo box secrets show hearthold    # token to give to the AI assistant
sudo box secrets show agenda       # account and password of the calendars (DAVx5 on Android, Settings → Calendar → Accounts on iPhone)
sudo box secrets show budget       # password of the Actual server
sudo box secrets show subscriptions  # account and password of Wallos
sudo box secrets show photos       # e-mail address and password of Immich
sudo box secrets show dns          # account and password of AdGuard
sudo box secrets share        # the passwords on a page of the box, for 5 minutes: to copy them to a phone or a computer
box pair                      # QR codes to set up a phone (sudo box pair --iphone for an iPhone)
box apps                      # applications installed (sudo box apps add immich, sudo box apps remove wallos)
sudo box setup                # run the installation again: repair, or change a setting (--domain, --local…)
sudo box remote               # access from outside: connect, then what is left to do
sudo box invite lea@example.org  # let someone open their account in Vaultwarden
box logs paperless            # logs
box down / box up             # stop, start again (the data stays)
sudo box update               # install the latest version (--check: only see whether there is one)
sudo box backup setup         # choose where the backups go, and run them every night
sudo box backup               # back up now (list: available backups)
sudo box restore              # put a backup back
sudo box uninstall            # remove everything but the data and the secrets
sudo box uninstall --purge    # also delete the papers, photos, passwords and everything else of the box (typed confirmation)
```

**`--purge` deletes the data of every application**: papers, photos, password vaults, calendars, budget, subscriptions, and the
settings and secrets in `/opt/hearthold-box`. It leaves the other files of the data folder alone, and refuses a folder that the box
did not mark (`.hearthold-box` file).

### The week on your phone

`box devices add` shows a QR code: the phone that scans it sees the appointments of the next 7 days and the deadlines of the next 30 days,
without AI and without being able to change anything ([home screen](accueil.en.md)). Install the certificate of the box first.
`box devices` lists the connected phones, `box devices remove ID` cuts one off. These connections are not backed up: after
`box restore`, connect the phones again.

`sudo box devices add --deposit` connects a phone that can also **add papers** to Paperless (photo, file, « Share » on Android).
The first time, the box makes the Paperless account `depot`, which can only add, and a workflow that takes that account off the papers added:
otherwise Hearthold would not see them. A paper without an owner is visible to every Paperless account allowed to view documents, until you
give it one. The AI stays read-only. With `--public` the box refuses, unless you add `--from-internet`; opening the box to the Internet later
turns this off.

### Ask for help

`sudo box report` prepares a text to join to a request for help: versions, memory, disk, state of the applications and the **number** of
errors in their logs. It holds no name, address, domain, password, paper title or line of a log. It is shown first, then saved if you
say so; nothing is sent. `sudo box report --share` puts it on a page of the box, for 5 minutes, with a button to copy it. If the installation
fails, `get.sh` shows this report by itself. To try the box and tell us what you think: [testing the box](tester-la-box.en.md).

## Update

`sudo box update` looks for the latest published version, asks for confirmation, then:

1. downloads the archive of that version and checks its signature: it must come from the Hearthold repository, for that exact version;
2. downloads the new images while the box is still running, and runs `box backup` if backups are set up;
3. stops the box and copies the databases, settings and secrets in place;
4. installs the new version and checks it, **closed to the network**: every application must answer, and no paper may be missing;
5. opens the box and deletes the copy.

The box is unavailable for a few minutes. If it is the DNS server of the home (AdGuard), the Internet stops working during that
time too. If a step fails, the former version comes back with its former data: a database converted by a new version cannot
always be read by the old one. The failed state is set aside, not deleted; `box status` tells where it is. After a power cut,
run `sudo box update` again: the box is first put back in order.

- **A disk for the data?** Put the whole data folder on it (`--data-dir`), not just one of its subfolders (the photos, for
  example): `box update` refuses to run if a disk is mounted inside, because it could not go back.
- Papers and photos are not copied again, that would take too long: the copy shares their files (hard links). It protects them
  from being moved or deleted, not from being rewritten in place. Only a real backup covers that.
- Once the update has succeeded, there is no way back: it would erase what you added since.
- A new version can install itself at night: `sudo box update auto on` (`off` to stop). It is off at first, and backups must be set
  up. The box waits 3 days after seeing a version, in case a bad one is withdrawn. If the installation fails, the former version
  comes back, that version is no longer tried by itself, and the home page of the box says so. After a power cut in the middle
  of an update, the box repairs itself when it starts; after a second sudden stop with the same version, it no longer tries it
  by itself.
- A new major version of PostgreSQL is refused until the box knows how to convert it.
- Is your box older than this command (0.8 or earlier)? One last time, by hand, without options: data, settings and passwords
  are kept. There is no automatic way back in that case: first copy `/opt/hearthold-box` and the data folder, with the box
  stopped (`box down`).
  - Installed with `git clone`: `git pull` in the `hearthold` folder, then `sudo box/install.sh`.
  - Installed from an archive: download `hearthold-box-<version>.tar.gz` from the
    [releases page](https://github.com/hearthold-app/hearthold/releases), then `tar -xzf hearthold-box-<version>.tar.gz` and
    `sudo ./hearthold-box-<version>/install.sh`.

## Be told when something goes wrong

The box checks itself every 15 minutes, and its home page says whether all is well or what is wrong (except on a box open to the
Internet: anyone would read it). To receive a message as well:

`sudo box alerts on` asks where to send the messages: an [ntfy](https://ntfy.sh) topic (`https://ntfy.sh/a-long-name-nobody-can-guess`,
to open in the ntfy application of the phone) or a Discord webhook. A test message is sent at once. It is off at first.

`sudo box alerts on --phones` tells the phones of the household instead, where [notifications](accueil.en.md#being-told-on-the-phone-notifications)
are on, with no other account; never those connected for a single member. If Docker or Hearthold is what stops, this way stops
too: keep ntfy or Discord as well (`--to ADDRESS`) if you want to know. Both work together.

It tells you if an application no longer works, if the disk is almost full or missing, if
the backup is more than two days old, if the address of the machine has changed, or if an update failed. **One message** per
problem, only if it lasts, then another when all is well again. `sudo box check` runs the check at once.

Messages name applications and folders of the box, never a paper, a person or an amount. If the whole machine stops, it can no
longer tell you: another machine would have to watch it.

## Back up and restore

Plug in a USB disk, then type `sudo box backup setup`: it shows the disks plugged in and asks which one to use.
The files already on that disk stay. A new, empty disk is prepared after you confirm; the disk of the system is never offered.
The chosen disk then opens by itself at each start.

For a NAS already mounted, give its folder: `sudo box backup setup --to /mnt/nas/hearthold`.
For remote storage, give its address in the format of [restic](https://restic.readthedocs.io/) and its keys in a file:
`sudo box backup setup --repo s3:https://… --env-file keys.env`.

A NAS, or another machine, also works by SFTP, without mounting anything: `sudo box backup setup --repo sftp:USER@NAS:/folder`.
The box makes its own key and shows a line to paste in the SSH keys of that account. Give it an account for backups only.
The box remembers the identity of the NAS from the first connection, and stops if another machine answers in its place. If you replaced or
reinstalled the NAS, run the same command again: it shows the former and the new identity, and asks for a confirmation.

**Write the password that is displayed somewhere other than the box** (paper, phone). The backups are encrypted: without it,
nobody can read them, not even you. `sudo box backup password` shows it again; `sudo box status` reminds you until you have
confirmed that it is written down.

- The box then backs itself up every night at about 3:30, without stopping. `box status` gives the date of the last successful
  backup and warns after two days without one.
- Backed up: papers, photos, calendars, budget, subscriptions, password vaults (Vaultwarden), ad-blocking settings (without the
  history of requested sites), settings, passwords and certificate of the box.
- Kept: 7 daily, 4 weekly and 12 monthly backups. They are checked every week.
- A backup folder serves one box only.
- Disk unplugged? The backup fails and writes nothing in its place.

`sudo box restore` goes back to the latest backup (`--snapshot` for another one, see `sudo box backup list`). What the box held is
set aside in a `.replaced-…` folder of the data folder, not deleted. There must be room for both, and no disk mounted inside the
data folder.

**Machine dead or lost?** Follow [My box is dead](box-morte.en.md): on a new machine, `sudo box restore` finds the disk and asks for
the password you wrote down.

For a NAS or remote storage, first run `sudo box backup setup` with the same address, then `sudo box restore`.
Passwords and certificate are the former ones. If the address has changed, correct it on your devices.

## If the address of the machine has changed

Without a reserved address, the router may give the machine another one: nothing answers any more. `sudo box status` reports it
and offers two solutions:

- **give the machine its former address back** (reservation on the router), then `sudo box up`: nothing to change on your devices;
- **move the box to the new address**: run `sudo box setup`. Data, settings, passwords and root
  certificate are kept; what remains is to correct the address on your devices, or the names of your domain.

### Give the box a name (on trial)

`sudo box setup --name hearthold`: the box also answers to `https://hearthold.local`, and that name stays right when its address
changes. Links, QR codes and applications then use the name; the numeric address goes on working. After this change, connect the
phones, the calendars and the AI assistant again.

Windows, macOS, iPhone and desktop Linux find that name by themselves, with nothing to set. So does Android, in its recent
versions; this is still to be checked on real phones. The name works on the home network only, so not through Tailscale. To go
back: `sudo box setup --name none`.

For this, the box installs `avahi-daemon` and listens on every address of the machine. It still refuses anything that does not
come from a private network.

## First steps

The home page of the box starts with "To begin": the certificate, the passwords, a first paper, a phone, the address to reserve, the backup. In detail, application by application:

- **Papers**: drop a PDF or a photo in Paperless, then choose its type. Every new paper already bears the "Deadline" field:
  fill it in if there is a date not to miss.
- **Phones**: step by step, app by app, in [setting up phones](telephones.en.md). `box pair` displays two QR codes to scan with the camera, with the phone on the home Wi-Fi. The first one opens the
  home page (certificate to install, links to everything). The second one, for Android, opens DAVx5 with the address, account and
  password of the calendars already filled in: it contains that password, show it only to the household.
  On iPhone and iPad, `sudo box pair --iphone` offers a profile to install instead (Settings → Profile Downloaded): install **and
  trust** the certificate of the home page first. The profile is kept in memory for 5 minutes at most, never on the disk.
  If the address of the box changes, remove the former profile from the iPhone before installing the new one.
- **Calendars**: without the QR code, on Android, DAVx5 → "Login with URL and user name"; on iPhone, Settings → Calendar →
  Accounts → Other → Add CalDAV Account. Address, account and password: `sudo box secrets show agenda`. Hearthold reads all the
  calendars of the household and never writes to them.
- **Budget**: open Actual, enter the server password, create a budget (or import one). Hearthold finds it by itself; until then,
  it answers that the source is not available. An end-to-end encrypted budget is not read.
- **Subscriptions**: open Wallos with the household account (`sudo box secrets show subscriptions`). The e-mail address of the account
  is a placeholder: replace it in your profile if you want reminders by e-mail. If Wallos already had an account, the box
  leaves it alone.
- **Passwords**: `sudo box invite ADDRESS` for each person, who then opens their account at the address displayed. Nothing is sent
  by e-mail. Invite **just before**: until the account is opened, anyone who knows the invited address can open it in their
  place from the home network. Only that person knows their master password: **the box cannot recover it**, so it should be
  written down in a safe place. Then use the Bitwarden application or extension, "self-hosted", with the address of the
  passwords. Hearthold and the AI assistant never have access to them.
- **Photos**: install the Immich application on the phones, with the address of the photos, then the e-mail address and password
  of `sudo box secrets show photos` (the address is a placeholder, used only as a user name). This account administers Immich: create
  one account per person there. Hearthold searches the photos of the household account only. The first search takes a minute or
  more: Immich downloads its models (about 2 GB, from `huggingface.co` and `hf.co`), which then run at home. If it never ends, a
  DNS filter (Pi-hole, AdGuard Home…) is probably blocking `us.aws.cdn.hf.co` or `xethub.hf.co`: allow them.

## Block ads (AdGuard Home)

Added on request: `sudo box apps add adguard`.

**Nothing changes at home until your router gives the address of the machine as DNS server** (DHCP settings). Know this before
you do it: **if the machine stops, nobody has Internet** at home any more, including during an update or a restart. Write down the
former setting of the router, so that you can put it back. Do not add a second "backup" DNS server: devices would use it too, and
ads would come back from time to time. Before removing AdGuard from the machine, or uninstalling the box, put the former setting
back. Also keep another DNS server for the machine itself: if AdGuard broke down, it could no longer download anything to repair it.

If ads still get through, the router may also announce its own DNS over IPv6, which devices then use instead (AdGuard listens on
IPv4 only here). And not every router lets you change the DNS: you can then set it device by device, in the Wi-Fi settings.

The box sets it up for a home: it answers the local network only, keeps one day of history of requested sites (90 by default in
AdGuard) and asks DNS4EU, a European service, with Cloudflare as a fallback. Everything can be changed in AdGuard, the installer
does not come back to it. Hearthold and the AI assistant have no access to that history.

## Reach the box from outside (Tailscale)

Without opening a port on your router, and without a domain name. Phones keep the **same addresses** as at home: nothing to set up
twice.

1. `sudo box apps add tailscale`.
2. `sudo box remote` displays a QR code: sign in to Tailscale, or open an account (there is a free plan).
3. Run `sudo box remote` again: it says what to tick on the Tailscale site to open the way to the box.
4. On each phone, install the Tailscale application with the same account.

If the box changes address, run `sudo box remote` again: the new one has to be accepted in the same way, the former one is no
longer used.

Good to know: **this access depends on a third party and on an account there**, the Canadian company Tailscale. If it closes or
changes its terms, you lose access from outside; at home, the box goes on without it. Exchanges are encrypted end to end: it does not
see your papers, but it knows your devices and their Internet addresses. **Whoever gets into that account reaches your box**:
protect it with two-factor authentication. The passwords of the applications are still asked for. The whole machine can be reached at
that address, SSH included, but not the other devices of the home. To stop: `sudo box apps remove tailscale`, then
remove "hearthold-box" on the site. This connection is not in the backup: after a restoration on another machine, run
`sudo box remote` again.

## What is still missing

- No single sign-on for now.

## Sheet for a babysitter or a guest

On the home page of the box, "Sheet for a babysitter or a guest" opens a page to fill in and print: phone numbers, the address for the
emergency services, allergies, instructions, Wi-Fi with its QR code. **Nothing is sent, not even to the box**: the text stays in the
browser, and is kept there only if you tick the box for it (never the Wi-Fi password).

## What is in the box

Images are pinned by digest (`@sha256:…`) in `box/versions.lock`, with their source; `box/scripts/pin.sh` gives the digest of a
new version. The Hearthold container runs read-only, without any Linux privilege. Secrets go through files (Docker secrets),
never through environment variables visible in `docker inspect`. Every change to the box is tested by a real installation in
CI: installation, a document sent, read by Hearthold over HTTPS, installed again, uninstalled, then installed again.
