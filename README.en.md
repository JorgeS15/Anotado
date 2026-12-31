# Anotado

*[Português](README.md)*

Anotado is a notes and checklist app with private accounts you host on your own Docker server.
Edit notes offline in the **Android app** or **web app (PWA)** and sync across devices.

**[Download the official APK](https://github.com/JorgeS15/Anotado/releases/latest)** · [Release notes](https://github.com/JorgeS15/Anotado/releases/latest)

[Install the server](#install-docker) · [Set up Android](#android-app) · [Install the PWA](#web-app-pwa) · [Update](#updating-to-v170) · [Troubleshoot sync](#sync-and-recovery)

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
| `BACKUP_ENCRYPTION_KEY` | no      | Passphrase (16+ characters) to encrypt the copies sent to WebDAV (AES-256-GCM). Decrypt one with `docker exec -i -e BACKUP_ENCRYPTION_KEY='…' anotado node src/decrypt-backup.ts < file.enc > backup.json`. |
| `TRASH_DAYS`        | no       | Days notes stay in the trash before being deleted (default `30`).          |
| `ANOTADO_API_TOKEN` | no       | Token for automations (24+ characters). See [Automations](#automations).    |
| `TRUST_PROXY`       | no       | `true` (default) behind a reverse proxy; `false` if the port is exposed directly. |
| `AUTH_HEADER`       | no       | Single sign-on through Authelia, Authentik or another proxy: the header with the signed-in user (e.g. `Remote-User`). |
| `AUTH_USERS`        | no       | With `AUTH_HEADER`, the proxy users allowed in (comma separated). Empty: all. |
| `VAPID_SUBJECT`     | no       | Contact sent to push services (`mailto:…` or `https://…`).                  |
| `UPDATE_CHECK`      | no       | `false` to stop checking GitHub once a day for a new release.               |
| `ANDROID_CERT_FINGERPRINTS` | no | SHA-256 fingerprints (comma separated) of other builds of the Android app, besides the official one. |
| `LOG_LEVEL`         | no       | Log detail (`docker logs anotado`): `error`, `warn`, `info` (default: startup, each API request, sign-ins, errors) or `debug`. |
| `TZ`                | no       | Time zone.                                                                  |

Data lives in `/data/anotado.db` (SQLite). By default, the server keeps the last 30 daily backups in `/data/backups/anotado-YYYY-MM-DD.json`. See [Backups and restore](#backups-and-restore).

Backups live on the same disk as the database. To keep a copy elsewhere, set `BACKUP_WEBDAV_URL`
(for Nextcloud: `https://cloud.example.com/remote.php/dav/files/USER/Anotado/`, with an app password);
each daily backup is copied there, and retried an hour later if it fails.

The update check only asks the GitHub API for Anotado's latest public release; nothing about your
server is sent.

### Image tags

| Tag                 | Updated                                                   |
| ------------------- | --------------------------------------------------------- |
| `latest`            | On every merge to `main`                                  |
| `1.7.0`, `1.7`, `1` | When a new version reaches `main` (automatic release)     |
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

### Private accounts on one server

Omit `ANOTADO_USERS` to keep the current login. To enable accounts, add `ANOTADO_USERS: "${ANOTADO_USERS}"` under `environment` in Compose. Set this variable in your private `.env` file, replacing the placeholders with distinct passwords of at least eight characters.

```dotenv
ANOTADO_USERS='{"ana":"<password-ana>","rui":"<password-rui>"}'
```

Run `docker compose up -d`. Use the same server address and sign in as `admin` with the existing password or enter the additional username and password. Names start with a lowercase ASCII letter and accept lowercase letters, digits, hyphens and underscores up to 32 characters. Sign out before switching users. Use separate browser or device profiles on shared devices because offline data lives locally.

Each additional account has its own database under `DATA_DIR/users/<name>` and daily backups under `BACKUP_DIR/users/<name>`. Removing an entry disables server access after restart and retains the data. Reusing the name reopens that library. There is no public registration or note sharing. The API token, WebDAV uploads and proxy login apply to the original account only. With proxy login, explicitly restrict `AUTH_USERS` to the owner.

## Android app

The [official APK](https://github.com/JorgeS15/Anotado/releases/latest) bundles the interface and uses Android System WebView. Keep WebView up to date. **You do not need Chrome or Brave.**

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

## Updating to v1.7.0

1. On each device, tap the cloud icon and choose **Sync now**. Check that no edits are pending. Save a copy with **Menu → Export backup** before updating.
2. Update the server first. If you pin the image, change it to `ghcr.io/jorges15/anotado:1.7.0`. Run these commands in the directory containing your Compose file.

   ```sh
   docker compose pull anotado
   docker compose up -d anotado
   ```

3. Check the version at `https://notes.example.com/api/health` using your own domain.
4. Install the [v1.7.0 APK](https://github.com/JorgeS15/Anotado/releases/latest) over the previous official version without uninstalling or clearing data. In the PWA, choose **Update** when prompted.

Older clients may have settings changes or permanent deletions refused. Update them before retrying.

On first start, the server migrates existing attachments and history automatically. Keep a copy of the data directory before upgrading. An older server requires the pre-upgrade database. Sync transfers changes since the last valid cursor and downloads missing files. Previously viewed history pages can be restored offline when their attachments are cached. Android delivers late reminders for up to 24 hours.

## Organize and edit notes

- Use the folder icon to assign a folder, comma-separated tags and a custom color. Use the same
  icon in the list to filter by folder and all selected tags.
- Attach PNG, JPEG, GIF, WebP, PDF, plain text, CSV, DOCX, XLSX, PPTX, ODT or ODS files with the paperclip.
  Each note can hold up to 10 files totaling 4 MiB. Tap a file to save a copy. Attachments are available
  offline, included in JSON backups and increase sync traffic.
- Select text for bold, italics or strikethrough. Preview hides the Markdown markers.
  Scroll the toolbar horizontally for undo and redo. Use the magnifier or Ctrl+F to search titles, text and lists.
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

`N` new note · `L` new checklist · `/` search · `?` show shortcuts · `Esc` or `Ctrl`+`Enter` close
the note · `Ctrl`+`P` print it · `Ctrl`+`F` find in note · `Ctrl`+`Z` / `Ctrl`+`Shift`+`Z` undo or redo text edits. In checklists: `Enter` new item, `Tab` sub-item, `Alt`+`↑`/`↓` move it,
`Ctrl`+`Space` tick it.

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

### Build the Android app

To build, run `npm ci && npm run build:android` in `web/`, then `gradle assembleDebug` in `android/`.
For signed releases, configure the `ANDROID_KEYSTORE` (base64 of the .jks) and
`ANDROID_KEYSTORE_PASSWORD` repository secrets.

### Tests

```sh
(cd server && npm ci && npm test)
(cd web && npm ci && npm run check && npm run build)
(cd e2e && npm ci && npx playwright install chromium && npx playwright test)
```

To release, bump the version in `server/`, `web/` and `e2e/package.json` (they must match), add a
`## [X.Y.Z]` section to `CHANGELOG.md` and merge to `main`. CI publishes the images, tags `vX.Y.Z`
and creates the GitHub release.

## License

See [LICENSE](LICENSE).
