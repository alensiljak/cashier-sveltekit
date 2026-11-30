# Sync

Sync keeps your devices up to date with each other by exchanging changes, again and again. The Sync page shows the channels you use and whether they have changes to exchange. Choose the channels in [Settings](/help/settings), under **Sync**.

- [WebDAV Sync](/help/webdav-sync) — through a folder on a WebDAV server.
- **S3** — through a bucket in S3-compatible storage. Its page works like the [WebDAV one](/help/webdav-sync).
- [Peer Sync](/help/peer-sync) — directly between two devices that are online at the same time.

What S3 and WebDAV keep can be [encrypted](/help/storage-encryption), and is by default. The [Devices](/help/devices) page lists your devices for all channels.

## Status and Sync now

**Check** compares everything a channel carries with this device: the shared settings, the working set, the scheduled transactions and the Beancount files. **In sync** means all of it matches.

**Sync now** transfers what changed on one side. On S3 and WebDAV that includes new and changed Beancount files, in both directions, and it uploads waiting [history snapshots](/help/history). With Peer Sync, this device pulls the files that are newer on the other one; it sends none.

Some things wait for you, and Cashier says how many: a file changed on both sides, and a file deleted on one side. Nothing is overwritten or deleted without being asked. After **Sync now** on the S3 or WebDAV page, you can settle them right there, or open **Review files**.

## Missing changes

Sync saves changes to S3 and WebDAV as numbered files. If one is missing, Cashier merges everything it can, and the [notifications](/help/home) say whose changes are missing. Run **Sync now** on that device, then on this one: it notices that its file is gone and uploads the changes again. The file is also merged if it turns up later.

- If **later changes cannot be applied** without the missing ones, the notice says so. It stays until they arrive.
- Otherwise you can **Dismiss** it, for example if you know the changes have reached you another way.

## Uploading changes

Changes to the shared settings, the working set and the scheduled transactions wait on the device until they are uploaded to S3 or WebDAV, each of which has its own list. They are kept when you close the app. Beancount files are not part of it: they are transferred by **Sync now**, or from the channel's page.

The Sync page, the home screen and the [notifications](/help/home) show how many changes wait. On the channel's page, **Preview** lists them, also without a connection, and **Upload now** sends them. A deleted record shows only as **Deleted record**, as nothing of its content is kept; a deleted shared setting also shows its name.

**Upload changes automatically**, on the S3 and WebDAV configuration pages, sends them 2 minutes after your last change. You can set another time, which applies to both. An upload is also tried when you leave the app, when the connection returns and when the app starts. A phone may not let the one on leaving finish; the changes then go at the next chance. A failed upload is tried again after 1, 5, 15 and then every 30 minutes, and **Retry** or **Upload now** tries at once. When Cashier needs an answer from you first, for example for the security key, it does not retry on a timer. Automatic upload does not download.

It is worth turning on: it gets a second copy off the device soon after a change.

**History snapshots** of this device wait too, but they are never uploaded automatically: only **Upload now** and **Sync now** send them. Until then the channel is not in sync. See [History](/help/history).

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

**Which settings to keep?** Devices that set up their settings separately may have different values. The first time they meet, Cashier shows the settings that differ, and you choose for each: this device's value, or the other side's. Settings that only one side has are kept. This also happens after you destroy the shared settings and restore them from a backup of format 1 or 2, which has no history of them.

Until you choose, the shared settings are not synced; everything else is. **Later** closes the question, and it comes back at the next sync. On S3 and WebDAV, sync again after you have chosen. Peer Sync goes on by itself.

## Trust a device first

If other devices have uploaded shared settings to S3 or WebDAV, **trust at least one of them** before your settings can sync. Cashier then asks you: tick the devices you know, after checking their names and fingerprints, and tap **Trust**. Trusting covers everything, so a trusted device's transactions and scheduled transactions are merged too. If settings differ, you are then asked which to keep. If you used **All from this device**, settings that only the other device has are still added.

**Later** closes the question. Your shared settings wait, and it comes back at the next sync. You can also tap **Trust** on the [Devices](/help/devices) page. If you cleared the app's data or installed it again, one of the devices may be your own earlier installation. A device set to read-only does not count; change that on **Devices**.

Your other device still has to trust this one before it receives your changes.

Why your settings are not just uploaded: Cashier first has to compare them with those in the storage. Without that, your other devices would later take either your values or their own without asking you.

You don't need to trust anyone while only this device has uploaded, or while it has no settings of its own. The working set and the scheduled transactions are still uploaded without trust, but nothing is merged from an untrusted device.
