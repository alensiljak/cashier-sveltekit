# Sync

Sync keeps your devices up to date with each other by exchanging changes, again and again. The Sync page shows the channels you use and whether they have changes to exchange. Choose the channels in [Settings](/help/settings), under **Sync**.

- [WebDAV Sync](/help/webdav-sync) — through a folder on a WebDAV server.
- **S3** — through a bucket in S3-compatible storage.
- [Peer Sync](/help/peer-sync) — directly between two devices that are online at the same time.

What S3 and WebDAV keep can be [encrypted](/help/storage-encryption), and is by default.

## Sync is not a backup

|                       | Sync                           | [Backup](/help/backup)                       |
| --------------------- | ------------------------------ | -------------------------------------------- |
| What it is            | an ongoing exchange of changes | a copy of your data as it was at one moment  |
| Where the data goes   | WebDAV, S3 or another device   | a file that you keep                         |
| A deletion or mistake | spreads to your other devices  | does not change a file you saved before it   |
| What you use it for   | working on several devices     | keeping a copy, or setting up a device again |
| Credentials           | never sent                     | only if you ask for it, encrypted            |

A synced server or bucket is not a backup, even though it holds your data: mistakes reach it too, and clean-up removes old history. Make a [Backup](/help/backup) if you want something to go back to.

## Shared settings

The shared settings sync like your transactions: changes to different settings are all kept. If two devices change the same setting before they sync, one value wins without a question, and not necessarily the newer one. A list such as the account groups counts as one setting.

**Which settings to keep?** Devices that set up their settings separately may have different values. The first time they meet, Cashier shows the settings that differ, and you choose for each: this device's value, or the other side's. Settings that only one side has are kept. This also happens after you destroy the shared settings and restore them from a backup.

Until you choose, the shared settings are not synced; everything else is. **Later** closes the question, and it comes back at the next sync. On S3 and WebDAV, sync again after you have chosen. Peer Sync goes on by itself.

## Trust a device first

If other devices have uploaded shared settings to S3 or WebDAV, **trust at least one of them** before your settings can sync. Cashier then asks you: tick the devices you know, after checking their names and fingerprints, and tap **Trust**. Trusting covers everything, so a trusted device's transactions and scheduled transactions are merged too. If settings differ, you are then asked which to keep. If you used **All from this device**, settings that only the other device has are still added.

**Later** closes the question. Your shared settings wait, and it comes back at the next sync. You can also tap **Trust** on the S3 or WebDAV page. If you cleared the app's data or installed it again, one of the devices may be your own earlier installation. A device set to read-only does not count; change that on **Trusted Devices**.

Your other device still has to trust this one before it receives your changes.

Why your settings are not just uploaded: Cashier first has to compare them with those in the storage. Without that, your other devices would later take either your values or their own without asking you.

You don't need to trust anyone while only this device has uploaded, or while it has no settings of its own. The working set and the scheduled transactions are still uploaded without trust, but nothing is merged from an untrusted device.
