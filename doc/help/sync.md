# Sync

Sync keeps your devices up to date with each other by exchanging changes, again and again. The Sync page shows the channels you use and whether they have changes to exchange. Choose the channels in [Settings](/help/settings), under **Sync**.

- [WebDAV Sync](/help/webdav-sync) — through a folder on a WebDAV server.
- **S3** — through a bucket in S3-compatible storage.
- [Peer Sync](/help/peer-sync) — directly between two devices that are online at the same time.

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

If the settings in the storage come only from devices you have not trusted, they cannot be compared, and the settings wait until you trust one of them.
