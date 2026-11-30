# Backup

The **Backup** screen saves your data and configuration to a file. The **Restore** screen opens such a file later, for example on a new or cleaned phone. The file does not have to hold everything: you choose what goes in.

A backup is a copy of your data as it is at that moment. It does not change afterwards, and nothing happens until you restore it. It is not [Sync](/help/sync), which keeps exchanging changes between devices and so spreads deletions and mistakes too.

## Create Backup

Tick what the backup should include:

- **Shared settings** — accounts, groups, budget, formats, forecast and the other settings your devices share. On at first.
- **Working set** — the new transactions you entered. On at first.
- **Scheduled transactions** — on at first.
- **This device** — the device settings (home cards and their periods, collapsed account groups, skipped price providers, device name, notifications, the WebDAV connection, the WebDAV, S3 and Peer Sync options, HTTP proxy, speech settings, the stale-sync warning, the hash that checks your [security key](/help/settings)) and the trusted Peer Sync devices, so you do not have to pair every device again. On at first. The device's own signing key and sync progress are not included, and neither are the names of the import and export folders.
- **Credentials** — off at first, see below.

Click **Backup** to download a file named with the current date and time, or **Share** to send it via your device's share sheet (where supported by the browser). The file is compressed. Its name ends in `.json.gz`, or in `.json.gz.enc` when it is encrypted. You can rename it: Cashier tells what it is from its content.

Where the browser cannot share a compressed file that is not encrypted, Share sends it as plain JSON, which can be restored the same way. Where it cannot share an encrypted file, the page says so: use **Backup** instead.

### Encryption

**Encrypt the file** is on at first. The whole file is then encrypted, so that whoever gets it cannot read your transactions, settings, trusted devices or addresses, and cannot change them unnoticed. Choose what locks it:

- **With my security key** — your [security key](/help/settings). The saved key is used without asking, except when the file holds credentials. If you have none yet, you set it at the first backup.
- **With another passphrase** — one you enter for this file, for example to share it without giving away your security key. It needs at least 12 characters. Use a long random one (the **Generate a random one** button makes one) and keep it in your password manager. It is not stored anywhere.

**Without the key or passphrase that locked a file, nothing in it can be recovered.** Changing your security key does not relock files saved earlier, so keep the previous one as long as you keep them.

With encryption off, anyone who gets the file can read it. A change to it shows through the signature.

### Signature

Every file, encrypted or not, is **signed** by the device that makes it, so that a restore can tell who made it and whether it was changed since. There is nothing to set up. A signature does not hide anything: that is what encryption does. A signed file cannot be edited, not even reformatted. A device that still has an ID of the earlier kind (see [Peer Sync](/help/peer-sync)) saves unsigned files.

### Credentials

Without **Credentials**, the file contains none: no passwords, keys or tokens. The rest of a connection (server URL, bucket, user name, proxy URL) is in **This device**, so after a restore you only fill in the blanks, for instance by copying the values from your password manager. The pages mark the missing WebDAV and S3 fields as **required**.

**Credentials** need an encrypted file. With them switched on, the file also holds all of these, whatever else you ticked:

- the WebDAV and S3 connections
- the TURN servers and the HTTP proxy
- the Mistral and Aware Super API keys
- the Scalable Capital tokens
- the Enable Banking application ID, private key and bank sessions
- the [security key](/help/settings) itself (its hash, which checks what you type, is always in **This device**)

Each connection is stored whole, so its secret stays with its address.

An old token or an expired bank session can still require you to sign in again.

Credentials are never synced between devices. This group is the only way they leave the device, so **Backup** and **Share** ask for your [security key](/help/settings) each time it is included. If you have none yet, you set it then. This also applies to a file locked with another passphrase, and whoever opens such a file with credentials gets your security key with them.

Older backups can hold a separate passphrase for S3 or WebDAV. Restoring them no longer sets one: [storage that has its own passphrase](/help/storage-encryption) asks for it.

## Restore Backup

Open **Restore** from the menu or the Sync page. On a new device, choose **Restore from backup** on the welcome screen, which sets up an empty app and opens it.

Click **Choose a file…** and select a backup file. For an encrypted one, the page asks for what locked it, the security key or the file's own passphrase, and you click **Open**. It may be an earlier security key than the one you use now. The page then shows the file's name, format version, whether it is compressed and encrypted, and whether it has credentials. **Opening a file changes nothing.**

### A device without data

If the shared settings, the working set and the scheduled transactions never held anything on this device, as on a new one, the page offers **Initialize all**. Everything in the file is ticked: untick what you do not want, then click the button. This loads the data with its history, and **This device** and the **credentials** too. Groups the file does not have are greyed out.

### One part at a time

The tabs show the **shared settings**, the **working set** and the **scheduled transactions**. Each shows how the file differs from this device, record by record, and lets you bring back the records you tick, or destroy this device's copy and load the file instead. See [Bringing data back](/help/history#bringing-data-back), which works the same for a file. Where this device has no data of that kind, the button is **Initialize**.

The tab **This device and credentials** restores those two. They are not compared record by record: tick what you want, then click **Restore**.

### Who made the file

The page also says who signed the file:

| The file                                | What happens                                                       |
| --------------------------------------- | ------------------------------------------------------------------ |
| signed by this device or a trusted one  | you can restore it                                                 |
| signed by an unknown device             | security warning: it was not changed, but who signed it is unknown |
| signed by a device you set to read-only | security warning                                                   |
| not signed, as all older files          | security warning: where it comes from is not known                 |
| signed, but the signature is wrong      | it was changed or damaged, and cannot be restored                  |

To restore from a file with a warning, tick **I trust where this file comes from**. Until then nothing can be restored from it. Do that only if you do: a forged file can change your data, add trusted devices and replace your connections, and what you restore can sync to your other devices.

**On a new or erased device, expect the warning**, as it trusts no device yet. An unknown device is shown with its fingerprint (such as `7KQ2-M9XA`), which you can compare with the one you know for it. If your security key opened the file, whoever encrypted it had that key. A signature cannot tell you that there is a newer file.

Restoring changes this device only. If you sync afterwards, anything in the backup that was never synced reaches your other devices too.

### What each part does

- **Bring back selected** writes the ticked records as new changes, which a sync sends to your other devices.
- **Initialize** and **Initialize all** load the file's data with its history, so a later sync brings what changed after the backup. Shared settings from files of backup format 1 and 2 have no such history: their values count as new changes. Empty settings are not restored.
- **Destroy and load this instead** replaces this device's copy of one part with the file's. It asks for its own confirmation (see [Settings](/help/settings) for what destroying does).
- **This device** overwrites the device settings the file has; others stay. **Trusted devices** are added: none is overwritten, and a device you removed is not brought back. Notifications are turned on only if the browser already allows them here. Otherwise turn them on in [Settings](/help/settings). The reminder time is always restored.
- **Credentials**: each connection and key in the file replaces the local one as a whole; the others stay. The exception is the **security key**: if this device has one set and the file holds another, yours is kept, with the hash that checks it, and the page says so. To use the file's key, change it in [Settings](/help/settings), which asks for the current one. Without credentials, a secret already on this device is kept only if it belongs to the same connection.
  Files of backup format 2 encrypt only their credentials, with a passphrase of their own, which the page asks for. Leave it empty, or enter a wrong one, and everything else is still restored; restore the file again to get the credentials.

Files of backup format 2 hold only the secret fields, not whole connections. If you restore their credentials without **This device**, a secret is added only to a local connection with the same address.

An invalid or damaged file is rejected before anything is changed. So is a file made by a newer version of Cashier: update the app first.

After restoring on a new device:

- Fill in the fields marked **required** on the WebDAV and S3 configuration pages.
- Pick the import and export folders again on their pages (the browser does not keep access to a folder across devices).
- Import your Beancount files, as a backup does not hold them — see [Ledger Import](/help/ledger-import) or [Sync OPFS ↔ Filesystem](/help/opfs-sync). That includes the Asset Allocation definition file, if you use one; check [File Storage](/help/opfs-file-storage) that it is there.
- **Pair the device again.** A restored device is a new device with a key of its own, so the others do not trust it yet. Add it from one of them (see [Peer Sync](/help/peer-sync)); that device then introduces it to the rest, which each ask you to approve it.

### Trusted devices

**Restore trusted devices only from a file you trust.** A trusted device can send data to this one. The page shows how many the file holds and how many would be added. Devices already on the list, and ones you removed, are not added.

An old backup can trust a device that you removed later. A new device does not know about the removal until it receives it from another one, so check the [Devices](/help/devices) page after restoring an old file.

### Which to use

| You want to                          | Do this                           | Result                                                               |
| ------------------------------------ | --------------------------------- | -------------------------------------------------------------------- |
| set up a new device                  | **Initialize all**                | the backup's data; a sync brings newer changes                       |
| get back single records              | **Bring back selected**           | they are current again, on your other devices too after a sync       |
| start over with one part             | **Destroy and load this instead** | the backup's data; a sync brings newer changes, deletions included   |
| combine the backup with what is here | **Select all added and changed**  | the file's records are written here; what only this device has stays |

A full restore (**Destroy and load this instead**) does not make old values current: a later sync brings the newer ones. Use **Bring back selected** for that. If you tried the demo data, destroy it before loading your own.

### The old device

The device the backup was made on stays a device of its own. Restoring merges, deletes and trusts nothing of it, and your restored device does not take its place. What it uploaded to S3 or WebDAV after the backup is merged only once you trust it.

- **If it is still in use**, pair with it or trust it like any other device.
- **If it is lost, or you have replaced it**, open [Devices](/help/devices) after connecting your storage:
  1. To keep what it uploaded, check its fingerprint, tap **Trust**, and then [Sync now](/help/sync). Skip this if you do not trust what it may have uploaded since you lost it.
  2. Tap **Remove**. This deletes its data in the storage, its [history](/help/history) snapshots included, and signs it out when it next goes to the storage. If you want something from its snapshots, get it first.

If it was lost or stolen, also see what signing out does not do on the [Devices](/help/devices) help page.

## Older backup files

Files made before the format version existed (settings and scheduled transactions only) can still be restored.

Files of backup format 1 and 2 keep the WebDAV connection, the card periods and the skipped price providers with the shared settings. These are device settings now, so they are restored with **This device**, which such a file then offers even if it holds nothing else for it.

Files of backup format 1 and 2 hold the scheduled transactions as a list, without their history. The browser offers the entries this device does not have, as **add**, and those it has in another version, as **update**. **Initialize** and **Initialize all** load the list. An entry of a very old file has no ID, so a version of it that was edited since cannot be recognized: it is offered as **add**, and bringing it back keeps both. Without history, sync cannot tell that the restored entries are older. After a sync, deleted entries can come back, or old versions can replace newer edits, also on other devices. This applies even if you destroyed the store first. If sync has your current scheduled transactions, leave them out and sync instead.
