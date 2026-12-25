# Setting up phones

[Version française](telephones.md)

Once per phone, on the home Wi-Fi. Start with the certificate: without it, the apps refuse the box.

## 1. The certificate (unless the box has a domain)

On the box, `box pair` shows a QR code. Scan it: the home page of the box opens with a warning, which is normal this one time. Open "Install the certificate of the box" there: the steps for your phone come first. In the lists, the certificate is called "Caddy Local Authority".

- **Android**: download it, then search for "CA certificate" in the settings of the phone. Choose **CA certificate** (not "Wi-Fi", nor "VPN and app"), "Install anyway", then the file. Not found? On a Pixel: Security & privacy → More security settings → Encryption & credentials → Install a certificate; the names change with the brand. Android then says that the network may be monitored: it says so for any certificate added by hand.
- **iPhone, iPad**: in **Safari**, download it and press "Allow", then Settings → Profile Downloaded → Install. **One step is left, often forgotten**: Settings → General → About → Certificate Trust Settings, at the bottom → turn it on.

Close the browser and open the home page again: the warning must be gone.

## 2. The apps

Install only those you use. The addresses are on the home page of the box.

| For | App | What to enter | Password |
|---|---|---|---|
| Photos | Immich | "Server Endpoint URL": address of the photos (`https://<address>:8448`) | `sudo box secrets show photos` |
| Passwords | Bitwarden, on the login screen: "Self-hosted" | "Server URL": address of the passwords (`https://<address>:8449`) | the one each person chooses, after `sudo box invite ADDRESS` |
| Calendars, Android | DAVx5, then the usual calendar app | nothing: second QR code of `box pair` | in the QR code |
| Calendars, iPhone | none: a profile to install (Settings → Profile Downloaded) | QR code of `sudo box pair --iphone`, valid for 5 minutes | in the profile |
| The week and the deadlines, without AI | none: the browser, then "Add to Home Screen" | QR code of `box devices add`; with `--deposit`, the phone can also add papers ([home screen](accueil.en.md)) | none: the code works once |
| Papers, budget, subscriptions | none: the browser | browser menu → Add to Home Screen | `sudo box secrets show paperless`, `budget` or `subscriptions` |

- **Immich**: create one account per person; the one of `sudo box secrets show photos` manages everything. In "Backup", choose the albums, then turn the backup on.
- **Bitwarden**: the master password cannot be recovered. Write it down somewhere safe.
- **DAVx5**: tick the calendars to synchronise at the end. The app is free on F-Droid, paid on Google Play.

## 3. If it does not work

- **Nothing answers**: is the phone on the home Wi-Fi, not on mobile data or the guest Wi-Fi? The box answers the local network only.
- **"Untrusted certificate" in an app**: do step 1 again; on an iPhone, the trust setting is almost always what is missing.
- **Everything stopped at once**: the address of the box may have changed. `box status` tells you ([box.en.md](box.en.md#if-the-address-of-the-machine-has-changed)).

**Not tried on a real phone yet.** The names of the menus come from the help pages of Apple and Google and from the source code of Immich and Bitwarden (December 2026).
