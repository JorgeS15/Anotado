# Anotado

[Português](README.md) · **English**

Anotado is a self-hosted app for notes and checklists. Run it on your own Docker server and add private accounts for other users.
Edit notes offline in the **Android app** or **web app (PWA)** and sync across devices.

**[Download the official Android APK v1.7.1](https://github.com/JorgeS15/Anotado/releases/download/v1.7.1/anotado-1.7.1.apk)** · [Release notes](https://github.com/JorgeS15/Anotado/releases/tag/v1.7.1)

[Install the server](#install-docker) · [Set up Android](#android-app) · [Install the PWA](#web-app-pwa) · [Update](#updating-to-v171) · [Troubleshoot sync](#sync-and-recovery)

<p align="center">
  <img src="docs/screenshot-desktop.png" alt="Anotado on a computer: colourful notes in a grid, with checklists and text notes" width="640">
  <img src="docs/screenshot-mobile-note.png" alt="A checklist open on a phone" width="180">
</p>

## Features

- **Notes and checklists** with templates, nested items, formatting, preview, history and autosave.
- **Folders, tags and nine named colours** with combined filters, pinning, archiving and multi-select.
- **Offline attachments** for images and documents, up to 10 files and 4 MiB per note.
- **Search** across notes with accent-insensitive matching, or find text within one note. Choose grid, list or compact view.
- **Android** with local reminders, optional biometric lock and two-way background sync.
- **Personalization** with light and dark themes, accent colour, font, size and spacing. Available in English and Portuguese.
- **Sign-in** with a password or passkey and session management. Trash is cleared after 30 days by default.
- **Daily server backups**, JSON import and export, [ColorNote import](#import-from-colornote), printing and Markdown export.
- **[Automations](#automations)** with Home Assistant, iPhone Shortcuts or Tasker to create notes and add checklist items.

See the [changelog](CHANGELOG.md) and [roadmap](ROADMAP.md) in Portuguese.

## What's new in v1.7.1

- Permanently deleting a note frees local storage once no other note, cached version or pending edit needs its attachments.
- Reopening history keeps older pages available offline while the server retains those versions. Restoring a version offline requires its attachments to be on the device.
- The server writes daily backups and JSON exports one note at a time. Downloads and WebDAV uploads use chunks, including encrypted uploads. Existing JSON backups still work.

## Install (Docker)

If you already have an Anotado server, go to [Android setup](#android-app) or [the PWA](#web-app-pwa).

For a new `amd64` or `arm64` installation, save the example below as `docker-compose.yml`.
Create a `.env` file alongside it with a line starting with `ANOTADO_PASSWORD=` followed by your password.
The example binds port 4008 locally for [Caddy](#reverse-proxy-caddy) on the same host.

```yaml
# docker-compose.yml
services:
  anotado:
    image: ghcr.io/jorges15/anotado:latest
    container_name: anotado
    restart: unless-stopped
    environment:
      ANOTADO_PASSWORD: "${ANOTADO_PASSWORD:?Set ANOTADO_PASSWORD in .env}"
      TZ: Europe/Lisbon
    volumes:
      - ./data:/data
    ports:
      - "127.0.0.1:4008:4008"
```

```sh
mkdir -p data && sudo chown 1000:1000 data   # the container runs as user 1000
docker compose up -d
curl -fsS http://127.0.0.1:4008/api/health
```

If you use the [repository Compose file](docker-compose.yml), replace the example password and adjust the port binding as shown above. The server rejects the placeholder `muda-esta-password`.

The last command should return `"ok":true` and the version. Configure [HTTPS](#reverse-proxy-caddy) before connecting your phone.

### Environment variables

| Variable            | Required | Description                                                                 |
| ------------------- | -------- | --------------------------------------------------------------------------- |
| `ANOTADO_USERS` | no | Additional private accounts as a JSON object. See below. |
| `ANOTADO_PASSWORD`  | yes      | Initial password. Changing the environment value overrides the in-app password and signs out all devices.                         |
| `PORT`              | no       | HTTP port (default `4008`).                                                 |
| `SESSION_SECRET`    | no       | Session secret. If unset, one is generated and stored in the database.      |
| `BACKUP_KEEP`       | no       | How many daily backups to keep (default `30`; `0` turns them off).          |
| `BACKUP_DIR`        | no       | Folder for the daily backups (default `/data/backups`), e.g. another volume or a NAS. |
| `BACKUP_WEBDAV_URL` | no       | WebDAV folder each daily backup is copied to (Nextcloud, a NAS…).           |
| `BACKUP_WEBDAV_USER` / `BACKUP_WEBDAV_PASSWORD` | no | Credentials for the WebDAV folder.                     |
| `BACKUP_ENCRYPTION_KEY` | no      | Passphrase (16+ characters) to encrypt the copies sent to WebDAV (AES-256-GCM). See [WebDAV backup and recovery](#back-up-to-webdav). |
| `TRASH_DAYS`        | no       | Days notes stay in the trash before being deleted (default `30`).          |
| `ANOTADO_API_TOKEN` | no       | Token for automations (24+ characters). See [Automations](#automations).    |
| `TRUST_PROXY`       | no       | `true` (default) behind a reverse proxy; `false` if the port is exposed directly. |
| `AUTH_HEADER`       | no       | Single sign-on through Authelia, Authentik or another proxy: the header with the signed-in user (e.g. `Remote-User`). |
| `AUTH_USERS`        | no       | Comma-separated proxy identities allowed to sign in as the owner. Required when both `AUTH_HEADER` and additional accounts are enabled. |
| `VAPID_SUBJECT`     | no       | Contact sent to push services (`mailto:…` or `https://…`).                  |
| `UPDATE_CHECK`      | no       | `false` to stop checking GitHub once a day for a new release.               |
| `ANDROID_CERT_FINGERPRINTS` | no | SHA-256 fingerprints (comma separated) of other builds of the Android app, besides the official one. |
| `LOG_LEVEL`         | no       | Log detail (`docker logs anotado`): `error`, `warn`, `info` (default: startup, each API request, sign-ins, errors) or `debug`. |
| `TZ`                | no       | Time zone.                                                                  |

Data lives in `/data/anotado.db` (SQLite). By default, the server keeps the last 30 daily backups in `/data/backups/anotado-YYYY-MM-DD.json`. See [Backups and restore](#backups-and-restore).

#### Back up to WebDAV

The default daily snapshots share a disk with the database. To keep an off-site copy of the owner's backups, add these entries under `environment` in Compose. For Nextcloud, create the `Anotado` folder first and generate an app password under **Settings → Security**.

```yaml
      BACKUP_WEBDAV_URL: https://cloud.example.com/remote.php/dav/files/USER/Anotado/
      BACKUP_WEBDAV_USER: USER
      BACKUP_WEBDAV_PASSWORD: "${BACKUP_WEBDAV_PASSWORD}"
```

Set `BACKUP_WEBDAV_PASSWORD` in your private `.env` file. The server retries failed uploads hourly. Check the last upload in **Menu → Server and backups**.

Set `BACKUP_ENCRYPTION_KEY` to encrypt remote copies with AES-256-GCM. **Keep a separate copy of the passphrase.** Local backups remain readable for in-app restores. To recover a remote copy using the same key configured in the container, run the following command and import `backup.json` through **Menu → Import backup**.

```sh
docker exec -i anotado node src/decrypt-backup.ts < anotado-2026-01-01.json.enc > backup.json
```

The update check only asks the GitHub API for Anotado's latest public release; nothing about your
server is sent.

### Image tags

| Tag                 | Updated                                                   |
| ------------------- | --------------------------------------------------------- |
| `latest`            | On every merge to `main`                                  |
| `1.7.1`, `1.7`, `1` | When a new version reaches `main` (automatic release)     |
| `sha-xxxxxxx`       | Each image published by CI                                |

Changes are listed in the [CHANGELOG](CHANGELOG.md) (in Portuguese) and on the
[releases page](https://github.com/JorgeS15/Anotado/releases).

### Reverse proxy (Caddy)

```caddyfile
notes.example.com {
    reverse_proxy 127.0.0.1:4008
}
```

The example assumes Caddy runs directly on the host. If Caddy and Anotado share a Docker network,
use `reverse_proxy anotado:4008`.
Use HTTPS for the public address and keep port 4008 private.

### Single sign-on with Authelia or Authentik

Anotado can use a trusted reverse proxy to sign you into the original account. This example assumes that Caddy, Authelia and Anotado share a Docker network.

```caddyfile
notes.example.com {
    forward_auth authelia:9091 {
        uri /api/authz/forward-auth
        copy_headers Remote-User
    }
    reverse_proxy anotado:4008
}
```

In the Anotado service, add these entries under `environment` and replace `jorge` with the owner's proxy username.

```yaml
      AUTH_HEADER: Remote-User
      AUTH_USERS: jorge
```

Protect the entire site with the proxy, keep port 4008 private and make sure the proxy overwrites the identity header. Anotado reads this header only when `TRUST_PROXY` is enabled. Every identity allowed by `AUTH_USERS` opens the same owner account.

### Private accounts on one server

Omit `ANOTADO_USERS` to keep the current login. To enable accounts, add `ANOTADO_USERS: "${ANOTADO_USERS}"` under `environment` in Compose. Set this variable in your private `.env` file, replacing the placeholders with distinct passwords of at least eight characters.

```dotenv
ANOTADO_USERS='{"ana":"<password-ana>","rui":"<password-rui>"}'
```

Run `docker compose up -d`. Use the same server address and sign in as `admin` with the existing password or enter the additional username and password. Names start with a lowercase ASCII letter and accept lowercase letters, digits, hyphens and underscores up to 32 characters. Sign out before switching users. Use separate browser or device profiles on shared devices because offline data lives locally.

Each additional account has its own database under `DATA_DIR/users/<name>` and daily backups under `BACKUP_DIR/users/<name>`. Removing an entry disables server access after restart and retains the data. Reusing the name reopens that library. There is no public registration or note sharing. The API token, WebDAV uploads and proxy login apply to the original account only. With proxy login, explicitly restrict `AUTH_USERS` to the owner.

## Android app

The [official APK](https://github.com/JorgeS15/Anotado/releases/download/v1.7.1/anotado-1.7.1.apk) bundles the interface and uses Android System WebView. Keep WebView up to date. **You do not need Chrome or Brave.**

1. Install the APK and open Anotado while connected to your server.
2. Enter the domain, for example `notes.example.com`, and tap **Open**. The server must be available over HTTPS at the root of the domain. A URL such as `https://example.com/notes` will not work.
3. Sign in and wait for the first sync. Tap the cloud icon to check the last refresh. You can now reopen the app, access saved attachments and edit notes offline.

Long-press the app icon and choose **Change server** to switch. The icon also offers new note and checklist shortcuts. Use Android’s **Share** menu to send text or links to Anotado.

Under **Menu → Android settings**, allow notifications, grant exact alarm access and optionally
enable the app lock. Unlock with biometrics or your device credential on startup and when returning
from the background. The lock hides note titles in alerts. It does not replace server sign-in or
encrypt the database. Back dismisses the active menu, dialog or editor first. Android handles
external links in a separate app.

### Android background sync

After sign-in, WorkManager checks for changes to notes and shared settings every 15 minutes
when connected. Android can delay runs to save battery. The app updates local alarms while
closed. A reminder created on another device shortly before it is due may arrive too late.

After verifying the session, the job uploads pending edits, deletions and settings.
Interrupted uploads stay queued for the next attempt. Use **Menu → Android settings** to disable the job or
check the last successful run. Signing out or changing servers cancels the previous job.
After a force stop, reopen the app.

## Web app (PWA)

To use a browser, open your server’s HTTPS address and sign in.

- **Android or desktop** — choose **Anotado menu → Install app** when available, or use your browser’s install option.
- **iPhone** — open the address in Safari and choose **Share → Add to Home Screen**.

The APK and PWA have separate sessions and storage. Before switching, sync pending edits in the original installation. Then sign in to the other one and check that your notes arrived.

## Updating to v1.7.1

1. On each device, tap the cloud icon and choose **Sync now**. Check that no edits are pending. Save a copy with **Menu → Export backup** before updating. Keep a consistent copy of the server data directory too. A JSON export does not include version history or account settings.
2. Update the server first. If you pin the image, change it to `ghcr.io/jorges15/anotado:1.7.1`. Run these commands in the directory containing your Compose file.

   ```sh
   docker compose pull anotado
   docker compose up -d anotado
   ```

3. Check the version at `https://notes.example.com/api/health` using your own domain.
4. Install the [v1.7.1 APK](https://github.com/JorgeS15/Anotado/releases/download/v1.7.1/anotado-1.7.1.apk) over the previous official version without uninstalling or clearing data. In the PWA, choose **Update** when prompted.

Older clients may have settings changes or permanent deletions refused. Update them before retrying.

When upgrading from a version before 1.7.0, the server migrates attachments and history on first start. Downgrading across that migration requires the original database. Sync transfers changes since the last valid cursor and downloads missing files. Previously viewed history pages can be restored offline when their attachments are cached. Android delivers late reminders for up to 24 hours.

## Organize and edit notes

- Use the folder icon to assign a folder, comma-separated tags and a custom color. Use the same
  icon in the list to filter by folder and all selected tags. Choose **No folder** to find unfiled notes. Use the pencil to rename a folder or tag across all notes.
- Attach PNG, JPEG, GIF, WebP, PDF, plain text, CSV, DOCX, XLSX, PPTX, ODT or ODS files with the paperclip.
  Each note can hold up to 10 files totaling 4 MiB. Tap an image to preview it in full screen, then choose **Download** to save it. Synced attachments are available offline and included in JSON backups.
- Select text for bold, italics or strikethrough. Preview hides the Markdown markers.
  On narrow screens the toolbar wraps onto multiple rows. Use the magnifier or Ctrl+F to search titles, text and lists.
- Choose a local font, line spacing and accent color under **Menu → Advanced customization**.

## Sync and recovery

Anotado saves edits on your device before uploading them. Changes arrive in real time while the app is open and connected. If the server and local copy are up to date, a sync check skips downloading notes and attachments again.

Tap the **cloud icon** to see the last refresh, last upload, last failure and pending changes.

| Situation | What to do |
| --- | --- |
| Two devices edited a note | Look for a copy ending in `(conflito)` and compare the text before deleting either version. |
| A deletion was cancelled | The note changed on the server or left the trash. Review the recovered version before trying again. |
| Another device deleted a note you edited offline | Choose **Save a copy** to keep your edit as a new note without reactivating the reminder. |
| The server rejected a note | Read the reason, edit the note or choose **Sync now** to retry. Other notes continue to sync. |
| Settings conflict | Choose the server or device settings. This replaces the entire set of colour names, templates and manual order. |

Starting with v1.6.1, the server retains the IDs of permanently deleted notes without their contents to prevent late edits from recreating them. An explicit import or restore can recover the original ID.

### Backups and restore

- **Menu → Export backup** saves notes and attachments on this device as JSON. **Menu → Import backup** sends the file to the server and requires a connection.
- Large imports validate every batch before writing. If the connection drops, keep the app open and the file available. **Resume** retries the first unconfirmed batch. Confirmed batches are retained.
- **Menu → Server and backups** lets you download or restore a daily backup. Restoring includes reminders and keeps notes created after the backup. To recover the content of a single note, open **More options → History** in the editor.

## Reminders

The bell in the editor sets a reminder. The APK schedules reminders locally, including offline
and while closed. Tap the alert to open the note. Alarms are restored after reboot and unlock.
Android may delay alerts without exact alarm access. Reopen after a force stop. Changes made on
another device take effect after sync. Disable PWA alerts on the same phone to avoid duplicates.

In the PWA, the server sends a notification to every
device with notifications on, even with the app closed; tapping it opens the note. The first time,
the browser asks for permission; **Menu → Server and backups** turns notifications on or off and
sends a test. On iPhone, notifications need the app installed on the home screen (iOS 16.4+).
Notifications go through the browser's push service, end-to-end encrypted (Web Push, no third-party
account needed).

## Import from ColorNote

1. In ColorNote, make a backup (**Settings → Backup**). The file is in `data/colornote/backup`
   (usually `.doc` or `.dat`).
2. In Anotado: **Menu → Import from ColorNote**, pick the file and the backup password (`0000` by default).
3. Choose the Anotado colour for each ColorNote colour and import.

Checklists, archived notes and dates are kept. Importing the same backup again updates notes instead
of duplicating them.

## Automations

With `ANOTADO_API_TOKEN` set, other apps can call the API with `Authorization: Bearer <token>`:

```sh
# Add items to a checklist by name (created if missing; existing items are not duplicated)
curl -X POST https://notes.example.com/api/lists/items \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"list": "Groceries", "items": ["Milk", "Eggs"]}'

# Create a note (or a checklist with "items")
curl -X POST https://notes.example.com/api/notes \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"title": "Idea", "content": "Some text", "color": "blue"}'
```

The full guide, with Home Assistant examples (`rest_command`, and voice with Assist), is in
[docs/automacoes.md](docs/automacoes.md) (in Portuguese; the YAML and JSON are the same in any language).

## Keyboard shortcuts

| Shortcut | Action |
| --- | --- |
| `N` / `L` | Create a text note or checklist |
| `/` / `?` | Search or show shortcuts |
| `Esc` or `Ctrl`+`Enter` | Close the editor |
| `Ctrl`+`P` | Print the open note |
| `Ctrl`+`F` | Find text in the open note |
| `Ctrl`+`Z` / `Ctrl`+`Shift`+`Z` | Undo or redo a text edit |

In checklists, `Enter` creates an item, `Tab` indents it and `Backspace` deletes an empty item. Use `Alt`+`↑`/`↓` to move an item and `Ctrl`+`Space` to toggle it. Hold `Ctrl` while clicking a note to select it. Press `Esc` to clear the selection.

## Development

Requires Node.js 22.18 or newer.

```sh
# Terminal 1: API on http://localhost:4008
cd server && npm install && ANOTADO_PASSWORD=test1234 npm run dev

# Terminal 2: frontend on http://localhost:5173 (proxies /api to port 4008)
cd web && npm install && npm run dev
```

```
server/   API (Hono + Node's built-in SQLite), auth, real-time events; serves the frontend
web/      Frontend (Svelte 5 + Vite + PWA), stores notes in IndexedDB for offline use
android/  Android app with a bundled WebView interface
e2e/      End-to-end tests (Playwright)
```

The client records the revision each edit started from. If two devices change the same content, the server keeps the latest edit and saves the other as a conflict copy. The client uses server time to compensate for differences between device clocks.

### Build the Android app

To build, run `npm ci && npm run build:android` in `web/`, then `gradle assembleDebug` in `android/`.
For signed releases, configure the GitHub Actions secrets `ANDROID_KEYSTORE` (the Base64-encoded keystore) and `ANDROID_KEYSTORE_PASSWORD`. Keep the original key safe. Android requires the same signing identity to install updates over existing installations. Without the secrets, CI produces a debug build and omits the APK from releases.

<details>
<summary>Create a signing key for a new independent distribution</summary>

```sh
keytool -genkeypair -keystore anotado.jks -alias anotado -keyalg RSA -keysize 4096 \
  -validity 10000 -dname "CN=Anotado"
base64 -w0 anotado.jks
```

Keep the keystore and its encoded contents private. Never commit them.

</details>

### Tests

```sh
(cd server && npm ci && npm test)
(cd web && npm ci && npm run check && npm run build)
(cd e2e && npm ci && npx playwright install chromium && npx playwright test)
```

### Publish a release

Use the same version in `server/package.json`, `web/package.json` and `e2e/package.json`. Add a
`## [X.Y.Z]` section to `CHANGELOG.md` and merge to `main`. CI publishes the images, tags `vX.Y.Z`
and creates the GitHub release. Merges that keep an already published version update the `latest` and commit-specific images without creating another release.

## License

See [LICENSE](LICENSE).
