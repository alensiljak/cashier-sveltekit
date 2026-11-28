# WebDAV Sync

WebDAV Sync exchanges your data with a folder on a WebDAV server, so that several Cashier devices can share it. It is [sync](/help/sync), not a backup: to keep a copy of your data as it is now, use [Backup](/help/backup).

Before using it, open **WebDAV Config** from the toolbar menu (also under Settings) and set the folder URL, username, and password/app token. They are kept on this device and are not synced, so set them on each device.

## Files

Four items can be synced independently:

- **Shared settings**
- **Scheduled transactions**
- **Working set** — the new transactions you entered.
- **Beancount files** — your ledger files.

Check the ones you want, or use **Select all**. Each item shows the last-modified time on the remote, refreshed automatically or via the refresh icon.

The first three are merged: only the changes since the last upload are sent, as small numbered files of this device, so devices never overwrite each other and little data is transferred. A `settings.json` file left in the folder by an older version is not used.

**Beancount files** are compared as whole files. A file changed on one side is uploaded or downloaded. A file changed on both sides is a conflict, and is not overwritten unless you choose **Keep this device** or **Keep folder**. A deletion waits until you confirm it. **Review files** compares the versions line by line, lets you merge them, and marks files that differ only in line endings as in sync.

If other devices have uploaded shared settings to the folder, you have to trust at least one of them before yours sync. The first time shared settings that were set up separately meet, Cashier asks about those that differ. See [Sync](/help/sync).

Tap the arrow next to **Working set** to list the devices that have uploaded to the folder. What trusted devices uploaded is merged into yours on **Download**. Tap **Trust** on an unknown device to add it, or open **Manage trusted devices** to mark a device read-only or remove its trust. The trash icon deletes a device's files from the folder; if the device is trusted, its changes are merged here and kept for the other devices first.

The uploaded changes pile up in the folder. **Compact now** (next to the refresh link) folds them into one snapshot and deletes the files every device has already applied. This also happens automatically after enough uploads. A device that was away for a long time simply takes the snapshot.

**Upload changes automatically**, in **WebDAV Config**, uploads the shared settings, the working set and the scheduled transactions as you change them. It does not download.

## Encryption

**Settings and credentials:** the shared settings hold no passwords or keys. The WebDAV connection is not part of them, so taking settings from elsewhere never changes it.

The files in the folder are encrypted with your security key, unless you switch **Encrypt the files** off in **WebDAV Config**. See [Encryption in remote storage](/help/storage-encryption). Changing the folder URL asks for the security key, as your password is sent to that address.

A folder written by an earlier version, with files named `cashier-...` directly in it, is not read. Once every device is up to date, upload from one of them to start it anew.

## Actions

- **Upload** — sends the changes of the checked items to the WebDAV folder.
- **Download** — merges what trusted devices uploaded for the checked items into this device. After the working set, a **Reload Ledger** button appears.

## Setting up a WebDAV server

Any WebDAV server works, but the simplest option is [RClone](https://rclone.org/), which can expose local storage or many cloud providers as a WebDAV endpoint without Cashier ever handling your cloud credentials directly:

```
rclone serve webdav <source> --allow-origin "*"
```

`<source>` is any storage remote RClone supports — a local folder or a configured cloud provider.

If the file listing looks stale, add a short `--dir-cache-time`, e.g. `--dir-cache-time 10s`.
