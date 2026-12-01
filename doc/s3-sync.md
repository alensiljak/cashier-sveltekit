# S3 and WebDAV: the remote storage channel

What an S3 bucket (or a WebDAV folder) holds for Cashier, and how the app uses it. The two are one channel: WebDAV has the same layout, in directories, and both are driven by the same folder library (`src/lib/services/folder/`). The design — what is synced, encrypted and kept complete — is in [backup.md](backup.md#channels); the user-facing pages are [Sync](help/sync.md), [WebDAV Sync](help/webdav-sync.md), [Encryption in remote storage](help/storage-encryption.md) and [Devices](help/devices.md). Earlier designs and decisions: `completed-projects/2026-10-05_s3-sync.md` (file sync), `completed-projects/2026-10-16_delta-sync.md` (CRDT deltas), `completed-projects/2026-11-13_sync-consolidation.md`, `completed-projects/2026-11-11_device-identity.md`.

## What is synced

| Item                   | Kind                             | How it is compared                         | Conflicts                |
| ---------------------- | -------------------------------- | ------------------------------------------ | ------------------------ |
| Shared settings        | CRDT (Yjs), delta sync           | per-device delta files, merged locally     | none, merge is automatic |
| Working set            | CRDT (Yjs), delta sync           | same as above                              | none                     |
| Scheduled transactions | CRDT (Yjs), delta sync           | same as above                              | none                     |
| Beancount files        | whole files, per device manifest | content hash vs. the hash at the last sync | per file, user decides   |
| Devices and removals   | signed JSON records              | by device ID                               | removal record wins      |
| History snapshots      | copies of saved files            | by name, each uploaded once                | none                     |

Credentials never leave the device through a channel. They are in an encrypted [saved file](backup.md#saved-files) or sent when a device [joins](backup.md#joining-a-device).

## The bucket or folder

The browser talks to the bucket directly (CORS), with no server in between. The protocol key of an object is its real path:

```text
cashier-storage.json                     marker: the encryption choice, a key check, a storage ID (new on each initialize)
crdt/settings/                           the shared settings, as CRDT objects
crdt/xacts/                              the working set
crdt/scx/                                the scheduled transactions
  snap-<ulid>.ydoc                       compaction snapshot: full state + the last delta number of each device it covers
  <deviceId>.<seq>.upd                   one delta of one device, numbered in order
  <deviceId>.<seq>.repair.upd            a delta that makes good what the storage had lost (after a removal, or files gone)
  <deviceId>.ack                         what that device has applied (compaction needs it)
  <deviceId>.ydoc                        legacy whole-state file, read, never written
devices/<deviceId>.json                  what a device publishes about itself (name, activity, what it has where)
revocations/<deviceId>.json              signed removal of a device; only the removing device writes it
data/files/<opfs path>                   shared Beancount files
manifests/<deviceId>.json                each device's last-uploaded hash per file path (the file sync's index)
history/<snapshot name>                  copies of history snapshots, in saved-file form
```

A `data/settings.json` left by an older version is not read. A WebDAV folder written by an earlier version with flat `cashier-…` names is not read either; it is re-initialized once every device has moved on.

## Encryption

- A choice per channel, **on by default**, recorded in `cashier-storage.json`, which every device reads before it uploads or downloads. Files are not compressed in remote storage.
- Each file is encrypted with AES-256-GCM and a fresh IV. The key is derived from the [security key](backup.md#security-key) with PBKDF2-SHA256. An encrypted file starts with a header that names the key that locked it; the header and the object's name are authenticated with the content (GCM additional data), so a file cannot be copied over another.
- A readable file in encrypted storage is refused; turning encryption off asks first, as anyone who can write to the storage could remove the marker.
- Changing the key or the choice converts every file, and a conversion interrupted halfway goes on later. Storage made by an earlier version with its own passphrase (`key.json`) is taken over: used as it is when the security key is that passphrase, otherwise converted after the passphrase is entered.

## Devices and trust

Each browser installation is a device with an ID derived from its signing key. Delta files and records are found by that ID in the object name.

- Current data is merged **only from trusted devices**; untrusted and read-only ones are skipped. Trust is managed on the one [Devices](help/devices.md) page for all channels.
- **Remove** (lost, stolen, replaced device) asks for the security key, publishes a compaction snapshot of what this device holds, deletes the device's objects in every reachable storage without merging them, and leaves a signed record in `revocations/`. What is pending when the storage cannot be reached is retried by **Sync now**, the upload queue and **Try again**.
- A removed device **signs out** when it learns of the removal, before it uploads or downloads: its saved credentials go, its data stays. It can join again under the same ID once approved again.
- After a removal, each remaining device compares the storage with its own data and uploads the difference as a `.repair` delta, so that a new device still gets everything the remaining devices hold. Missing delta numbers are read past, remembered and read again if they turn up; the user is told in the notifications.

## Delta sync (the three CRDT stores)

Code: `sync/deltaSync.ts` on a folder, `services/folder/crdtSync.ts` for status and previews.

- **Upload**: changes since the last upload go out as one new delta, `<deviceId>.<seq>.upd`, never overwritten. Changes wait in the saved [upload queue](backup.md#upload-queue) until uploaded — automatically after a delay if that is on, otherwise with **Upload now** or **Sync now**.
- **Download**: apply the newest snapshot if newer than the applied one, then each other device's deltas after the last applied number, in any order; a change that needs a missing one is held in memory and the missing number is reported.
- **Compaction**: any device may fold deltas that every active device has acknowledged into a `snap-…` object and delete them (also **Compact now** on the channel page). Only the newest snapshot is read, so a new one is always named to sort after the existing ones.
- **Destroy** of a store on one device marks the saved progress, rebuilds from the beginning on the next download, and uploads new changes as usual; see [backup.md](backup.md#delta-sync-after-destroy).
- Peer (WebRTC) sync exchanges the same documents directly; peer-merged changes reach the storage through the upload queue.

## File sync (Beancount files)

Code: `services/folder/fileSession.ts`, `files.ts`, `fileCompare.ts`, `syncPlan.ts`.

- Each device keeps a **manifest**: the hash of every file it last uploaded. The newest entry for a path across all manifests is the **remote** version; the **base** is the hash this device saw at its last sync of that path.
- `decide(direction, local, remote, base)`: only one side differs from the base → transfer in that direction; both differ → **conflict**, never overwritten automatically; identical → unchanged. Differences only in line endings can be marked equivalent.
- **Deletions** are a tombstone in the manifest and are never applied automatically — a missing file may mean cleared local storage. The user confirms each.
- The manifest is only an index: if it disagrees with the object, the object wins.

## The pages

- `/sync` is the hub: one row per channel with its status, and links to the channel pages, [Devices](help/devices.md), [History](help/history.md) and the notification list.
- The S3 and WebDAV pages are the same (`FolderSyncPage.svelte`): **Sync now**, the waiting changes with **Preview** and **Upload now**, a row for each kind of data with its status, **Browse the current data** (opens the storage as a source, without syncing), **Review records**, **Review files**, **Compact now**.
- `/util/s3-explorer` and `/util/webdav-explorer` list the objects and preview their content, for a look inside.
