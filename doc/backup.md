# Sync, History and Restore

How Cashier keeps its data safe and the same across devices: what happens to which data, and why.

This is the design as built: see [What is built](#what-is-built). The [project plan](projects/2026-11-28_backup-consolidation.md) has the tasks and the progress. The [help pages](help/backup.md) explain the app as it works now. The format that preceded this work is described in [Backup and Restore of a Whole Device](completed-projects/2026-11-12_backup-restore.md).

- [Sync, History and Restore](#sync-history-and-restore)
  - [Goals](#goals)
  - [Concepts](#concepts)
  - [Principles](#principles)
  - [The operations](#the-operations)
    - [Partial restore](#partial-restore)
    - [Full restore](#full-restore)
    - [Initialize](#initialize)
    - [The browser](#the-browser)
  - [Data](#data)
    - [Shared settings](#shared-settings)
    - [This device](#this-device)
    - [Credentials](#credentials)
    - [Not saved](#not-saved)
  - [Channels](#channels)
    - [Status and Sync now](#status-and-sync-now)
    - [Upload queue](#upload-queue)
    - [Encryption in remote storage](#encryption-in-remote-storage)
  - [History](#history)
    - [When one is made](#when-one-is-made)
    - [Where they are](#where-they-are)
    - [History screen](#history-screen)
  - [Saved files](#saved-files)
    - [Signed files](#signed-files)
    - [Reading a file outside Cashier](#reading-a-file-outside-cashier)
  - [Security key](#security-key)
    - [Changing the key](#changing-the-key)
  - [Joining a device](#joining-a-device)
    - [By invitation](#by-invitation)
    - [Without another device](#without-another-device)
  - [Devices](#devices)
    - [Removing a device](#removing-a-device)
    - [Signing out](#signing-out)
    - [Keeping sync complete](#keeping-sync-complete)
    - [Missing files](#missing-files)
  - [Destroy](#destroy)
    - [The confirmation](#the-confirmation)
    - [Safety](#safety)
    - [Delta sync after destroy](#delta-sync-after-destroy)
  - [Loading saved state](#loading-saved-state)
    - [Lists without history](#lists-without-history)
  - [File format](#file-format)
    - [Encrypted form](#encrypted-form)
    - [Version modules](#version-modules)
    - [Restoring older files](#restoring-older-files)
  - [Preventing omissions](#preventing-omissions)
  - [Limits](#limits)
  - [What is built](#what-is-built)
    - [Built](#built)
    - [Not built](#not-built)

## Goals

- One solution covers setting up a new device, getting back a deleted record, and insurance against a lost, reset or broken device. It is simple to understand and to build.
- The safety net is several copies: devices, remote storage and saved files. For important transactions, the Beancount files in Git are the final history.
- Wiping a device and setting it up again is simple.

## Concepts

| Term           | Meaning                                                                                  |
| -------------- | ---------------------------------------------------------------------------------------- |
| Current data   | what the data is now. Sync exchanges it                                                  |
| Snapshot       | the data as it was at one moment. It never changes. Sync does not merge it               |
| History        | the snapshots Cashier manages                                                            |
| Saved file     | a snapshot the user keeps outside Cashier                                                |
| Source         | anything that can be opened and read: remote storage, another device, a snapshot, a file |
| Channel        | a way to sync: S3, WebDAV or Peer Sync                                                   |
| Remote storage | an S3 bucket or a WebDAV folder                                                          |
| Security key   | the user's one key for sensitive operations and encryption ([below](#security-key))      |

Current data answers "what is true now", and carries deletions and overwrites to every device. History answers "what did I have before".

Where data is kept does not decide whether it is current data or a snapshot. A synced bucket holds current data, and snapshots kept in it are still snapshots.

## Principles

- Operations that remove or replace data are explicit. Only syncing and making snapshots can be automatic.
- The user chooses what is included. An option is not locked without a real need.
- One mechanism for each job. The same operation looks the same whatever the source or channel.
- Screens hold little text: short reasons next to disabled options, results, and short warnings where data can be destroyed or spread. Explanations go to the help pages, behind `?`.
- Destroying and restoring act on this device only. They send no reset or deletion marker to other devices. A later sync shares whatever this device holds that the others have not seen.
- A mistake that has already been synced is part of the current data. It is undone by bringing back the earlier values, which is a new change.

## The operations

| Operation       | What it does                                  | Sources                        |
| --------------- | --------------------------------------------- | ------------------------------ |
| Initialize      | loads a source into a device that has no data | any                            |
| Sync            | merges the changes made since the last sync   | remote storage, another device |
| Partial restore | makes selected records of a source current    | any                            |
| Full restore    | destroys, then loads a source                 | any                            |

Sync is never done with a snapshot: merging an older state does not bring back what was deleted or changed since.

### Partial restore

One browser serves every source. It shows what the source holds, such as the working set at that time, and how it differs from this device. The user selects records, or all of them, and brings them back.

A record brought back is written as a **new change**. It is the current value from then on, and sync carries it like any other. Records added after the snapshot stay. This takes the place of merge-restore on a device that has data.

Writing a record as a new change is not the same as merging the snapshot's saved state. Initialize and full restore load the state, with its history. Writing every record as new there could bring back records that other devices have deleted.

### Full restore

A full restore repairs one device. It destroys the local data and loads the source. Later syncs go on as usual, so they bring the changes made after the snapshot, deletions included. A snapshot is saved first. The history is kept.

A user who wants old values to stay current uses a partial restore.

### Initialize

| This device | Source or remote storage | What happens                                                     |
| ----------- | ------------------------ | ---------------------------------------------------------------- |
| empty       | has data                 | the data is loaded                                               |
| has data    | empty                    | this device's data is uploaded                                   |
| has data    | has data                 | the differences are shown first, and the user chooses what to do |

Merging is always safe, so "the user chooses what to do" is the browser, not a separate check: the
differences are shown, and going ahead runs the same merge as when one side is empty. Only the
shared settings can need a question first, when the two were made separately (see
[Shared settings](#shared-settings)).

### The browser

One screen opens any source and shows what it holds, section by section (shared settings, working
set, scheduled transactions), and how each record differs from this device now: added, changed or
deleted. The working set and scheduled transactions, and remote storage's current data, are too
large to show in full, so what is shown is the difference, not a listing of everything.

A source is one of:

- a **snapshot**, this device's own or a copy of another device's downloaded from a channel
- a **saved file**
- **remote storage**'s current data, read without starting a sync
- a **peer**'s current data, read without merging it

A saved file can also hold **This device** and the credentials, which have a section of their own.
It is not compared record by record: restoring overwrites and adds what is chosen (see
[This device](#this-device)). A snapshot holds neither. Remote storage and a peer never carry
either, as neither syncs (see [Data](#data)).

Where none of the three synced stores has ever held anything, as on a new device, **Initialize
all** loads what is chosen of the source at once, everything it holds being chosen at first. It is
there so that setting up a device takes one step.

Of the records, **all** means those the source would add or change. One that only this device has is
marked as deleted, and is chosen by itself, so that records added after a snapshot stay.

Opening a source never writes anything. What it offers next follows from [the
table above](#initialize) and from whether the store the browser is opening the source into has
ever held data (see [Full restore](#full-restore) and [Partial restore](#partial-restore)): Initialize
where it has none, Partial or Full restore where it does.

## Data

| Data                     | Synced                   | In history | In a saved file                     |
| ------------------------ | ------------------------ | ---------- | ----------------------------------- |
| Shared settings          | yes                      | yes        | optional, on by default             |
| Working set              | yes                      | yes        | optional, on by default             |
| Scheduled transactions   | yes                      | yes        | optional, on by default             |
| Beancount files          | S3, WebDAV and Peer Sync | no         | no, they come from Git              |
| This device              | no                       | no         | optional, on by default             |
| Credentials              | no, only sent at joining | no         | off by default, only when encrypted |
| Trusted, removed devices | have their own exchange  | no         | with This device                    |

### Shared settings

The shared settings are a CRDT document with one entry for each setting, like the two transaction stores. They then use the same sync, upload queue, history and browser.

- Changes to different settings merge. If two devices change the same setting before they sync, one value wins without a question, and not necessarily the newer one. A compound value, such as the account groups, is one setting.
- Settings that belong to one device are device settings, which makes this less likely: which account groups are collapsed (by title), the periods of the Expenses and Net Worth cards, and the price providers unticked on the Price Download page. The report filters stay shared, as choosing what to hide is work worth doing once. So do the other preferences, such as the date formats and the forecast.
- **Shared settings hold no secrets.** The whole WebDAV connection moves to the device settings, like the S3 one. A secret that enters the document would stay in uploaded changes and snapshots.
- **Moving the existing settings.** Each device converts its own settings, and the documents are then merged, as for transactions. The devices are assumed to have been synced before: where the values are equal, it does not matter which one wins.
- **When two separately made documents first meet**, the user is asked about the settings that both have with different values, before they are merged. The chosen values are written as new changes. Settings that only one side has are added. Until the user decides, the settings are not synced; the other data syncs as usual. A device checks for this before its first upload, as well as when it downloads. A document is given a name of its own with its first change, which is how two made separately are told apart.
  - Only a document's first change carries the name, so the check compares with **everything** the storage holds, or with a peer's whole state. Peer Sync therefore sends the settings whole, live updates included. A live update that would need the question is left alone until a sync is started by hand.
  - Each storage is checked until the device's settings and its contents have met. The saved progress records this, so that those who come later do the asking. Destroy removes the record. What the device uploaded earlier is part of the comparison, as a document made after a destroy is a separate one.
  - If nothing the storage holds can be read from a trusted device, the settings wait: they cannot be compared. **At least one of the devices that uploaded them has to be trusted**, and not read-only; the screens say so. The user is offered to trust them, from whichever sync runs into it, with each device's name and fingerprint. Nothing is ticked beforehand, and the offer says that trusting covers all of a device's data. After that the settings are compared. A device's own uploads need no trust. A device without settings of its own does not wait. Removing what an untrusted device wrote still works. The other data does not wait for trust.
  - What the waiting is for: a device that has met a storage merges what comes later without asking, as the newcomer has done the asking. A device that uploaded without comparing would skip that, and once it is trusted, one value would win without anyone being asked.
  - The app writes no settings by itself, or a new device would have values of its own and be asked.
- Writing a value that is already there makes no change.
- From a source, [Initialize](#initialize) and a full restore load the saved state of the shared settings with its history, so a later sync brings newer values without a question. A partial restore writes the chosen values as new changes. A list, as older files hold, is always written as new changes.
- What comes in is tried on a copy first, and refused as a whole if it would leave an invalid entry or bring in a device setting, or would empty the settings. The shared settings are never reset.
- Beancount files stay files, with conflict detection. A conflict or a deletion waits for the user.

### This device

This device is not synced, and a new device creates its own. A saved file can still hold it, which helps with a full restore. The device settings are not a CRDT document, as nothing merges them: a restore overwrites the ones the file has.

In a saved file it holds the portable device settings (home cards and their periods, collapsed account groups, skipped price providers, device name, notifications, sync options, speech engine, speech language, voice mode, Mistral model and stale-sync days), the sync setup, the trusted and removed devices and the source device ID.

Folder names are not included. A folder has to be picked again, so showing its old name would be misleading. This also applies when an older file holds them. Notifications are restored as enabled only if the browser permission is already granted. The reminder time is always restored.

### Credentials

- WebDAV connection
- S3 connection: endpoint, region, bucket, prefix, access key ID, secret access key
- TURN servers
- proxy connection: URL and key
- Mistral and Aware Super API keys
- Scalable Capital tokens
- Enable Banking application ID, private key and sessions
- the security key and its hash

**A connection is kept as one unit,** URL and secrets together, so that a secret cannot be paired with another URL. Secrets that are plain strings are whole values. Without credentials, the rest of a connection is kept as plain fields, and a local secret survives only when the connection details match.

Credentials are not synced. They leave the device only in an encrypted file, or when a device the user approves [joins](#joining-a-device). An old token or an expired bank session can still require signing in again.

**Credentials are never saved unencrypted in OPFS.**

### Not saved

- The device signing key (not extractable) and the peer ID. The sync group secret is sent at joining only
- Sync progress, last-sync times, hashes, file-sync baselines, pending introductions
- Folder names and folder handles
- Caches, price download status, bank balances, pending bank authorizations
- Reconciliation drafts and layout state in `localStorage`

## Channels

S3, WebDAV and a later channel that keeps files differ only in where the files are. One library does the rest, built on what works well in S3 and WebDAV sync now.

- It reads and writes a **folder** through four operations: list, get, put and delete. S3, WebDAV and `.cashier/` in OPFS are folders.
- WebDAV works like S3: the same layout, in directories, with the same objects, signatures and encryption.
- Current data is synced with delta sync: each device's changes as deltas, and compaction snapshots that fold them together. These compaction snapshots are internal and are **not** the history. A reset removes older ones, and only the newest two are normally kept.
- Opening a source and reading its records works the same for remote storage, a peer, a snapshot and a file.
- **Peer Sync** keeps no files. It exchanges current data directly, and both devices have to be online. To a new device, a peer is a source like the others.
- Later: a directory on the computer's disk, holding what a bucket holds. It could be carried by a tool such as Syncthing. It is not `.cashier/`, which is private to the app.

### Status and Sync now

A channel's status and **Sync now** cover all the data the channel carries. "In sync" means all of it matches. Sync now transfers what changed on one side and lists what the user has to decide: conflicts and deletions of Beancount files. With Peer Sync, which only pulls files, a file that the other device deleted is such a decision too, and so is one never synced before.

The S3 and WebDAV pages are the same: Sync now, the upload queue, and a row for each kind of data with its status, in the order of [Data](#data). Both link to the [one page for devices](#devices).

### Upload queue

Changes wait in a saved queue for each channel. Several channels can be on. The queue holds changes of the shared settings, the working set and the scheduled transactions. [History snapshots](#where-they-are) wait there too, but only the user uploads them, and the rest of this section is about the changes. **Beancount files are not in it**: Cashier does not edit them. Should it do so later, uploading them is designed separately. The queue is what delta sync saves for each storage, so there is no second record of the changes.

- The app shows that changes are waiting. They can be previewed, and uploaded at once with **Upload now**.
- Each channel has its own automatic upload setting. The upload starts 2 minutes after the last change, and the time can be set, one for all channels.
- An upload is also tried when the app is left, when the connection returns and when the app starts. A phone may not let the first one finish. The queue survives closing the app.
- A successful upload is reported by a notice that clears itself. A failed one can be repeated, and an automatic one is retried after 1, 5, 15 and then every 30 minutes. It is reported once, not with each retry. When the user has to decide something first, no timer retries it.

The automatic upload is the main insurance: a second copy off the device soon after a change. The queue holds only changes, and is not a copy of the data.

What waits, and a failed upload, are also in the [notifications](#notifications).

The preview needs no connection. A deletion shows as **Deleted record**: Yjs keeps the ID of a deleted record and nothing of its content, and saving a copy for the preview would be more state to keep right. For a shared setting the ID is its name, which is shown.

If remote storage is lost, replaced or empty, the app pauses and asks. It can tell by the marker: it is gone, or its ID is another one. Files without a marker are asked about too. The user reconnects or chooses other storage and initializes it from this device. This **discards the saved sync and upload progress** of the channel, or the app would think the data is already there. The user reenters secrets as needed.

### Notifications

One bell in the toolbar of every page opens one list of what is pending. It replaces separate icons and the banners on the Sync, Devices and Peer Sync pages. It is hidden when the list is empty.

| In the list                                                        | Counted by the badge | Goes away                      |
| ------------------------------------------------------------------ | -------------------- | ------------------------------ |
| this device was removed; another device was removed                | yes                  | dismissed                      |
| a device waits for approval; data of removed devices still pending | yes                  | resolved                       |
| missing changes                                                    | yes                  | found, or dismissed if allowed |
| a failed upload, check or sync; Beancount files to review          | yes                  | resolved                       |
| validation errors; changed ledger files                            | yes                  | resolved                       |
| scheduled transactions due or overdue; no sync for too long        | yes                  | resolved                       |
| changes or history snapshots waiting to be uploaded (an up arrow)  | no                   | uploaded                       |
| changes a check found waiting to be downloaded or exchanged        | no                   | synced                         |
| a new version of the app, with Reload; there is no popup for it    | no                   | reloaded                       |

- The entries are made from the current state; no list of notifications is saved.
- The list contacts no channel. What a check or sync found is known for the running session only. Changed ledger files are looked for only on **Check files**.
- The pages where something is managed keep their own view: introduced devices and pending deletions have their actions there, and the Sync page shows each channel's status.

### Encryption in remote storage

Cashier encrypts its files before uploading them, so that whoever can read the storage, its provider included, cannot read them. File names, sizes and times stay visible. HTTPS protects only the transfer.

It is a choice for each channel, **on by default**, and covers all the app's files there. It uses the [security key](#security-key). The encryption key is derived from it with PBKDF2, and every object is encrypted with AES-GCM and a fresh IV. More files do not make the security key noticeably easier to guess: its strength is what matters.

**The storage tells the devices.** Whether a file is encrypted can be told from the file itself: an encrypted one has a header that names its key, and a readable one is stored as it is. Files are not compressed in remote storage; if that comes, it needs a header too. The header and the file's name are authenticated with the content, so a file cannot be copied over another. In encrypted storage a readable file is refused.

A marker in the folder, `cashier-storage.json`, records the choice, checks a key, and has an ID that is new each time the storage is initialized. A marker that names a key is authenticated with it. One that says the files are readable cannot be. Every device reads it before it uploads or downloads:

- If encryption has been turned on, or the key changed, the device asks for the key. It does not ask when the key it has saved opens the storage.
- If encryption appears to have been turned off, the device asks before it uploads readable data, as anyone who can write to the storage could remove the marker. A device that has not used the storage asks too, as it cannot know.
- While the files are being converted, other devices wait. One of them can finish the conversion, with both keys, if the converting device cannot.

A new device that enters a new key for one storage replaces its security key, so its other storage with the previous key is converted too: there is one key.

**Changing it.** The device that makes the change converts the files in the storage, those of other devices included, without changing their content. Their signatures stay valid. A conversion that is interrupted goes on later, as each file says how it is encrypted. Until it is done, the converting device keeps the previous key. A device that writes with the old marker at the moment the conversion starts can leave a file behind that the others then refuse; the converting device looks for such files once more before it finishes, which does not close the gap entirely.

## History

A snapshot holds the shared settings and both transaction stores, the stores as saved state with their history. **Every snapshot in the history holds these three, however it was made**, so that there is nothing to guess about one. This device and credentials are not in it. The data is what matters: the rest can be set up again, and credentials must not be saved unencrypted in OPFS. A saved file, made by hand, holds what the user selects.

A snapshot has the form of a [saved file](#saved-files). It also says when it was made, by which device and why, and how many records of each of the three it holds. A store that was never set up on the device is left out, as are shared settings that hold nothing.

### When one is made

| Kind      | Rule                                                                                                                                            |
| --------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| Automatic | 30 records changed since the last snapshot, or any change once it is 7 days old                                                                 |
| Safety    | before clearing or deleting many records, importing over data, a partial or full restore, destroying, and a reset, also one from another device |
| By hand   | **Save snapshot now**                                                                                                                           |

The numbers of changes and days, and of snapshots kept, can be set, and the settings are shared. Automatic and safety snapshots can each be turned off. The rules are checked after changes and when the app starts, not on a timer. A safety snapshot is saved on the device before the operation, so it works offline.

- **What counts as a change:** the records of the three that were added, edited or deleted since this device's latest snapshot, of any kind, each counted once. What sync brought in counts too. With no snapshot yet, the comparison is with nothing, and the days count from when the app first finds data.
- **Delete all** in the journal is the operation that clears many records. No import writes over data: the importers only add. A reset also covers the one the app makes by itself.
- **Nothing to protect, nothing made:** none is made of stores that are all empty. A safety snapshot is also left out when the latest snapshot holds the same records.
- **A safety snapshot that cannot be saved stops the operation.** The user can turn safety snapshots off.

History does not hold every record that was ever there: one created and deleted between two snapshots is not in it.

A history snapshot is not a compaction snapshot of [delta sync](#channels). Current data is rebuilt from the compaction snapshots and the deltas alone: no change that comes later needs a history snapshot.

### Where they are

The history is a store of its own in `.cashier/` in OPFS, and works without remote storage. It is not encrypted there: it holds no credentials, and the same data is in the databases and on the screens. Losing the app's data loses it, with the databases. It protects against loss of the device only once copied elsewhere. Beancount files are not copied into it.

Snapshots are copied to the channels that are on:

- A snapshot has a unique name with its time and device ID, and never changes, so copying has no conflicts. Copies are matched by name, as a channel may encrypt its own. They are in `history/` in the folder, under the name they have on the device, encrypted or not.
- **Snapshots are not uploaded automatically.** They wait for the user. A waiting one shows as a pending change: the channel is not in sync, and the notice about uploads says that snapshots wait. **Upload now** and **Sync now** upload them. Changes of current data are uploaded as before, automatically where that is on. How this works in daily use is to be reviewed.
- **A device uploads and removes only its own snapshots.** It uploads each one once to each channel and remembers that, so a copy deleted there does not come back. What it remembers is discarded with the other progress when the storage is [initialized again](#upload-queue).
- A copy is removed only after the device removed the snapshot itself, and has noted that. A history that is merely missing, as after losing the app's files, removes nothing. The removal goes with the next **Upload now** or **Sync now**, and does not count as a pending change.
- Another device's snapshot is downloaded when it is opened. It is not added to the history here: nothing would remove it, and after a restore from that device it could count as this device's own.
- Each device keeps its newest 20 snapshots, apart from the [kept ones](#history-screen). One removed before it was uploaded never reaches a channel.

**In remote storage a snapshot is an exception** to the way [other files are stored](#encryption-in-remote-storage). It has the form of a saved file, encrypted in encrypted storage and not in readable storage, so that a file downloaded by hand opens with nothing but what locked it. It does not use the marker, and its file name is not authenticated. In its place:

- The [signature](#signed-files) covers the time, the device and the reason inside the file, and the app checks them against the file name.
- As with other files, a readable one is refused in encrypted storage.
- Turning encryption on or off, or changing the security key, converts the snapshots separately: each is opened as it was and written anew. Its content and signature stay.

### History screen

It lists the snapshots. Each entry shows why it was made, its device and date, and where its copies are. Opening one opens the [browser](#partial-restore).

**Keep** exempts a snapshot from automatic removal, and is initially on for those made by hand. With it off, such a snapshot counts among the newest 20 like any other. Only the device that made a snapshot can set it, on its own entries. That is enough, as no other device removes the snapshot automatically. It is saved on the device, beside the history, as the snapshot itself never changes.

There is one term, snapshot. A saved file is a snapshot kept outside Cashier, and is not another kind of thing.

## Saved files

The user saves a snapshot to a file, with the groups of [Data](#data), and opens one to browse it, initialize from it or restore it.

- Each file is either **unencrypted or encrypted as a whole**, as the user chooses. Encryption is on at first, as for remote storage. **Including credentials requires encryption.**
- The security key is asked for each time the file holds credentials, also when another passphrase locks it. Without credentials, the saved key encrypts without asking.
- Whole-file encryption keeps transactions, settings, trusted devices and connection addresses private, and stops unnoticed changes by someone who cannot open the file. Without the security key or passphrase that locked it, nothing in the file can be recovered.
- An encrypted file carries what is needed to open it besides that key or passphrase, the key derivation parameters, and **never the key** itself. It also says which of the two locked it, so that opening it asks for the right one. It does not depend on its name or on the marker of a storage (see [Encrypted form](#encrypted-form)).
- A snapshot in encrypted remote storage has the same form. Downloaded, it opens as a saved file with the security key. A single delta cannot rebuild anything.
- An encrypted file is shared only as it is. Where a browser cannot share it, it has to be downloaded.
- The names end in `.json` (plain), `.json.gz` (compressed) or `.json.gz.enc` (compressed and encrypted). The app goes by the content, not the name. Sharing an encrypted file from a phone has to be tested.
- Snapshots in the history do not hold **This device** or credentials.
- An unencrypted file can be edited by anyone who gets it. A [signature](#signed-files) shows that, but restore trusted devices only from a file you trust.

### Signed files

Every saved file and snapshot is signed with the key of the device that made it, whether encrypted or not. No further key exchange is needed: a device ID is derived from its public key, and trusting a device saves that key. The file carries the public key. The signature covers the whole content, so also the time, the device and the reason.

| What the app finds          | What it tells the user                                    | Can it be restored?      |
| --------------------------- | --------------------------------------------------------- | ------------------------ |
| signed by a trusted device  | that device made it, and it was not changed since         | yes                      |
| signed by an unknown device | it was not changed since, but who signed it is not known  | after a security warning |
| no signature                | where it comes from is not known (so for formats 1 and 2) | after a security warning |
| a signature that is wrong   | it was changed or damaged                                 | no                       |

The warning can be overridden, because no device that the file's maker was known to may be left, as after losing every device.

- **The device's own signature** counts as a trusted one.
- **A device set to read-only** gets the warning too, as its data is otherwise ignored.
- **Trust is judged by the key** saved when the device was trusted here, before anything of the file is restored.
- A snapshot that names another device than its signer has a wrong signature.

A device that is [initialized](#joining-a-device) gets the public keys of the trusted devices then, and it syncs only with trusted devices. What signatures cannot do, and the cases still to be worked out:

- A blank device trusts nobody, and the trusted devices inside a file cannot vouch for that file. That the security key opens an encrypted file shows that whoever encrypted it had the key. An unencrypted one stays unverified, unless the user recognises the fingerprint.
- Signatures do not show that newer snapshots were deleted and an old, genuine one left.
- To be worked out later: files of a removed device, of a device that has only an ID of the earlier kind and cannot sign, and of the earlier identity of a device that was set up again.

### Reading a file outside Cashier

`scripts/read_backup.py` writes a file's content as readable JSON on the user's computer (`uv run scripts/read_backup.py <file>`). Decrypting alone is not enough, as the stores are saved as encoded Yjs state. It asks for what locked the file, shows credentials only when told to, and its output is not protected. It follows the file format, and has to change with it. It checks the signature and says who signed the file, but cannot know whether that device is trusted. It reads formats 1 to 3, and its test (`tests/unit/readBackupScript.test.ts`) runs it on their samples.

## Security key

One key of the user's, shared by their devices. It unlocks sensitive operations, and encrypts remote storage and saved files. The devices are the locks. It takes the place of a separate passphrase for each channel.

**When it is needed.** The user sets or enters it when it first protects something: connecting storage, joining devices, saving a credential or encrypting a file. Using the app on one device without these does not need it. It has at least 12 characters, as an encrypted file can be copied and guessed at offline. It belongs in a password manager.

**What the device saves.** The key itself, as a credential, because automatic uploads are encrypted without asking. It is never displayed. A salted, deliberately slow hash is saved too, which checks what the user types and stays when the credentials are removed. Neither is in the shared settings or their history.

It is asked **each time**, before:

- exporting credentials, or sending them to another device
- removing another device
- changing the address of a storage connection, as WebDAV sends its password to the configured server
- changing the security key

**Encryption.** Encrypted remote storage uses it. So does an encrypted saved file, unless the user types another passphrase for that file, for example to share it. Opening a file asks for whatever locked it.

**On other devices.** A device that [joins](#joining-a-device) receives it, or the user enters it. It is changed on one device, which converts the storage. A device that finds its key no longer opens the storage asks for the new one. Replacing a saved key needs the current one too. Without encrypted storage, as with Peer Sync only, devices do not learn of a change, and each is changed by hand. A saved file with credentials can carry the key; restoring does not replace a key that is set without the current one. A restore does not ask for that one: it keeps the set key and its hash, and says so, and the key is changed in Settings. A file's key that matches the hash is restored, as when only the credential is missing. A device with no key gets the file's, with a hash of it, so that it counts as set.

**A forgotten key** cannot be recovered. The device can be erased, **credentials included**, and set up again. The key is never just cleared. Erasing removes the [credentials](#credentials), the sync group secret among them, and the key with its hash, so that a new one can be set. Connection addresses, other device settings and all data stay. Among the settings is how far the device has numbered its uploads: starting again at 1 under the same device ID would make the others skip what it uploads.

It protects against someone using the app on an unlocked device. It does not protect against someone who reads or changes the browser's storage: the data and credentials there are not encrypted. Whoever learns the key can decrypt everything it locked, if they get the files.

**Storage made earlier** has a passphrase of its own. The user sets the security key to it, if it is long enough, or the storage is converted. It gets a marker either way. Where it is not converted, its files keep their earlier form, and the marker says that its key may have such files. WebDAV folders with the earlier flat file names are not read.

### Changing the key

When the security key is set or changed, a notice says that files saved earlier may still be locked with a previous key or passphrase, and that the user has to keep it to restore them. Changing it does not relock saved files.

## Joining a device

### By invitation

1. On a device of the group, **Add a device** shows a link, which the user shares with the new device. If it opens in the wrong browser, it can be pasted into the right one. A QR code can come later.
2. The new device opens it. The link only establishes the connection and holds no credentials. It works once and expires, so a leaked one only lets someone ask.
3. The existing device shows the new one's name and fingerprint. The user chooses what to send, and approves. Sync connections are selected; other credentials are not. Approving asks for the security key.
4. The existing device sends the choice, the security key, the trusted devices and the sync group secret.
5. The new device initializes from remote storage or from the peer.

Approving the wrong device gives it what was chosen, so the fingerprint matters. A short code typed by hand would add nothing while a long link still has to be transferred.

- **What can be chosen** is every [credential](#credentials) the device has. The security key always goes, and so do the trusted and removed devices and the sync group secret. The rest of [This device](#this-device) does not. Everything goes in the approval, over the direct connection that the signed hellos are bound to.
- **It is applied by the rules of a restore:** what is sent replaces the same setting, a set [security key](#security-key) is kept and the device says so, no trusted record is overwritten, and a removed device is not brought back. What is sent about the two devices themselves is not taken.
- **A new device needs no other setup.** An invite link opens on a device without data too, which is set up once approved.
- **Joining writes no shared setting** on a device that has none, or it would no longer count as having no data. It uses the invite's discovery network until it has loaded the settings, which name it. If the app is restarted before that, the network is the default one again.
- **Step 5** offers each configured storage and the approving peer as sources for [the browser](#the-browser), with [Initialize all](#initialize). Beancount files come with **Sync now**.

### Without another device

The user enters the connection details and secrets, which come from outside the app, for example from a password manager, or opens a saved file. Onboarding offers both. With a connection, the user then trusts the devices on the [Devices](#devices) page and opens the storage. Other devices still approve the newcomer before they accept its changes.

## Devices

One page lists the devices, their trust, their last activity and where each has data. [A listed device](#looking-at-a-listed-device) can also be looked at, before deciding what to do with it. Devices are told apart by ID and fingerprint, **never by name**, as two can have the same one. Each browser installation is a device of its own, also on the same phone, and restoring does not give a device the old identity.

A device can be marked read-only: its data is ignored.

### Looking at a listed device

It shows what the device has that may not be here. Looking writes nothing. What it can show depends on how the device is reached; both are shown where both apply.

| The device                         | What is offered                                                                             |
| ---------------------------------- | ------------------------------------------------------------------------------------------- |
| trusted and online over Peer Sync  | **Open**: its current data as a source in [the browser](#the-browser)                       |
| has changes in files in S3, WebDAV | a check: how many records it changed that are not merged here, for each of the three stores |
| neither                            | nothing. Its snapshots are on the History screen, if there are copies                       |

The two answer different questions:

- **The peer** shows every difference between the two devices. A record shown as changed or deleted may be newer **here**, so bringing it back can restore an old value.
- **The storage check** counts only the device's changes that wait in its own files. Storage keeps no full copy for each device, and what has been combined into a snapshot no longer says who made it. So nothing waiting does not mean that everything the device ever had is here. Where its files are missing or cannot be read, the check says that it cannot tell. It is the check made before [removing a device](#removing-a-device), and works for an untrusted device too.

To take everything, trust the device and sync. The check offers no records to pick.

### The device a backup was made on

A restore records nothing about it and does nothing to it. It is a device like any other: its data is merged only once trusted, and only **Remove** deletes it. Whether it is lost, replaced or still in use is for the user to act on, with **Trust**, **Sync now** and **Remove**. Nothing asks, and nothing is merged or deleted automatically. A backup can be restored onto a second device while the first is in use, and a guess that is wrong must not cost data.

Earlier versions recorded it as this device's previous ID and asked whether it was lost. A record still waiting for the answer is dropped. The previous ID now means only the one a device had before its ID was derived from its key.

### Removing a device

One action, for a lost, stolen, replaced or abandoned device, separate from merging. Any listed device can be removed, also one that no longer syncs. This replaces removing unseen devices in bulk, and the separate remove and evict.

- It asks for the security key.
- If the device has records that are not merged, it says so and asks for confirmation. It does not block the removal, and does not merge them. It also reminds the user of the device's snapshots, which are deleted. If this cannot be checked, it says that.
- It deletes the device's data in remote storage, its snapshots included, removes it from sync here, and tells the other devices with a signed record. **Only the removing device writes the record** to storage, also when it tries again later; others do not put it back where it is missing. Storage that cannot be reached is cleaned up later, and shown as pending. This needs no automatic upload, as the user asked for it. If the device is approved again first, its data there stays. The user can also give up on what is pending, as for storage the device no longer has a connection to: the device stays removed, and what is left stays there.

### Signing out

A removed device removes its saved credentials, the security key and the sync group secret among them, when it learns of the removal. All [credentials](#credentials) go; a connection keeps its other fields. It keeps its data and the security key's hash, and says what happened. It checks for removals **before** it uploads or downloads. The removing device publishes its device record in the storage, as the removed one may need it to check the signature. A removal that arrives over Peer Sync counts only from a trusted device.

| What a device finds                                                        | What it does                          |
| -------------------------------------------------------------------------- | ------------------------------------- |
| in its remote storage, a signed removal that names itself, from any signer | signs out                             |
| a removal that names another device                                        | applies it only from a trusted device |
| expected data missing, or storage empty or replaced                        | pauses and asks; keeps the secrets    |
| storage not reachable                                                      | keeps the queue and secrets; retries  |

An unfamiliar signer has to be enough for the device itself: a user whose only device is lost removes it from a new one, which the lost one has never trusted. So anyone who can write to the storage can sign a device out. The user can enter the secrets again, and such a person could already damage the stored data. Missing data never counts, as a wrong folder or a failure could cause it, and clean-up deletes deltas.

**Joining again** is joining anew, under the same device ID. A removal older than the moment the user entered the secrets again does not sign the device out. The other devices accept it once they approve it again. A device that approves it deletes the removal record at its next sync, and keeps a later one. The returning device needs to know nothing about the removal: it numbers its uploads on, and [what the storage lacks](#keeping-sync-complete) of its data is uploaded like any device's.

**What this is for.** It cuts off an ordinary thief. It does not erase data, and does not stop someone who keeps the device offline, copies its secrets or deletes the record. The reliable way is to change the storage access credentials at the provider; new data may then also need a new security key. That is for a suspected targeted attack. A device that can no longer reach the storage cannot read the record, so changing the credentials first prevents the sign-out. Cashier stores no administrator credentials, only access to the storage.

### Keeping sync complete

Removal does not merge, yet the storage must not lose what the remaining devices hold. A device's later changes can build on changes of the removed one. Without those, a new device gets neither them **nor anything that device changed afterwards**, as Yjs applies a device's changes in order.

For each synced document:

1. Before it deletes anything, the removing device publishes a compaction snapshot of what it holds. It first merges what the others have in the storage, but nothing more of the removed device. If the newest snapshot cannot be merged, nothing is removed, as the new one would take its place.
2. A device **compares the storage with what it holds**: it builds what the storage's newest snapshot and deltas make, and looks for anything it has beyond that, deletions included. Only if there is, it uploads **that difference**, as a delta. Nothing is uploaded otherwise. A delta, not a snapshot: a new device reads only the newest snapshot, but applies every device's deltas.
3. It compares before an upload, also one with nothing else to send, in two cases:
   - **it has learned of a removal**, also one that has been undone since. What the removed device wrote counts as gone. Afterwards it forgets what it had read of the removed device, which, if approved again, joins anew. A removal of the device itself does not count.
   - **files are gone** that it wrote or read, and the newest snapshot does not include them. This needs no knowledge of the removal, and covers files lost for any reason. It is done once for the same files and snapshot.

- A device that is [rebuilding after destroy](#delta-sync-after-destroy) compares once it has finished.
- A new compaction snapshot is named to sort after those in the storage, even if one was named by a device whose clock is ahead. Only the newest is read, so it could otherwise stay unread.

What a remaining device had merged is in the storage again once it has synced. Until then a new device can lack some of it, and gets it afterwards. Records that no remaining device had merged are gone. The confirmation says that records already merged elsewhere stay. Peer Sync keeps no files, so needs none of this.

### Missing files

A device **never waits for a missing number**: it takes every delta it has not read. This is safe, as Yjs updates can be applied in any order. It needs care, though:

- **Missing numbers are remembered**, and read if they turn up. A missing delta that only deleted something holds nothing back, so the deleted record would otherwise stay for good.
- **A change that needs a missing one** is held back by Yjs, in memory only. Deltas read while something is held are read again until nothing is.
- **A snapshot says what it lacks**: besides the last number of each device, the numbers below it that it does not include. A device that takes it remembers them too, and compaction never deletes a delta that the snapshot lacks. So missing numbers do not stop compaction. While something is held back, there is none.
- **A repair delta**, the upload that follows a comparison, is named `<device>.<seq>.repair.upd`. With the rest of the storage it holds all its device held, so its readers no longer miss that device's earlier numbers. A device whose own files are gone uploads one even if the storage has their content some other way, for this reason.

**The user is told** about missing numbers in the [notifications](#notifications), to run **Sync now** on the device that wrote them. The entry is gone once a sync finds the changes. It can be dismissed, unless later changes wait for the missing ones: no repair may come, for instance when another device has already restored the content. Numbers before the first one ever read of a device are not reported, as a device that joined again starts there.

Cases that these rules do not cover stop with an error, for the user to decide.

## Destroy

Destroy deletes one store's local data **and history**, and leaves an empty, initialized store. It starts a full restore, and repairs a device that is set up again from sync. It is offered for both transaction stores and the shared settings.

It is not a reset:

| Reset                                     | Destroy                  |
| ----------------------------------------- | ------------------------ |
| needs an empty store                      | works on any store       |
| writes a reset marker                     | writes no marker         |
| other devices adopt it                    | affects this device only |
| publishes a snapshot, removes old objects | touches nothing remote   |

It is never a hidden side effect.

### The confirmation

- It says what is deleted, with the record count, that only this device is affected, and that only data in a snapshot or another copy can be recovered.
- It says what is set up to recover from. With nothing, it says that the data is permanently lost without a copy. A configured sync is never presented as a guarantee.
- It offers to save a file. The app cannot tell whether the file was saved.
- Destroy stays disabled until the user says that they have checked for a usable copy, or accept permanent loss.
- It does not require a working sync, so a store can be destroyed offline.

### Safety

- Live Peer Sync is disconnected. No sync starts as a side effect of destroying.
- No other app tab may be open, as it could write the old data back. Open tabs are detected with the Web Locks API (`utils/appTabs.ts`). A tab opened while a destroy is running is not blocked.
- Destroy does not schedule an automatic upload.
- The document is swapped in place, without a reload.

### Delta sync after destroy

A destroyed store keeps the device ID. Without special handling:

- the saved progress would say updates were already applied, and they would be skipped
- downloads would skip this device's own uploads, so its later changes would not be recovered, and changes by other devices that depend on them might not apply
- the unsent queue could still upload the data that was destroyed

The entry point is `destroyLocalStore(kind, store)` in `sync/deltaSyncRegistry.ts`. It uses `CrdtDocStore.destroy()`, which must not be called on its own while the store may be synced.

1. **Syncs under way are finished and closed.** A closed sync takes no more work and cannot save its old progress. No new sync is set up while a destroy runs.
2. **The destroy is marked before it happens**, with one value per store (`delta-sync-epoch:<kind>`). Saved progress from before the mark does not count. This covers every remote, including ones with no saved progress or not currently configured. If the app stops before the store is deleted, the next sync merely applies everything again.
   - Cleared: `snapId`, `applied`, `bucketSV`, `outbox`, `legacy`, `acked`, `pendingSnapshot`.
   - Kept: `nextSeq`, `owner`, `retired`, `checkedRemovals` (the removals the storage was [compared](#keeping-sync-complete) for).
3. **The remote is then `rebuilding`.** This device's own deltas and legacy state files are applied like any other.
4. **Each download starts from the beginning** until one succeeds. Yjs keeps an update that waits for another one in memory only. Progress from an unfinished download would count it as applied, and a restart would lose it. A remote with a rejected object, or with a change that waits for a missing one, is therefore downloaded in full every time.
5. **The numbering goes on.** It also follows this device's entry in the newest snapshot, in case there is no saved progress and the deltas are compacted.
6. **Nothing is removed or acknowledged** while rebuilding: no acknowledgement, compaction, legacy clean-up, reset, publishing of a reset, retiring or forgetting. Uploading new changes still works.
7. The rebuild ends after a download with no errors, nothing held back and no postponement. A [missing number](#missing-files) alone does not keep it open, as it may never come. It raises no warning about unsent changes.
8. Destroy reports its own replace reason, `destroy`. With `reset`, delta sync would publish it and remove this device's remote deltas and older snapshots.

Peer Sync compares the documents themselves, so it needs no special handling. A rebuild cannot recover data that no source holds any more.

## Loading saved state

- Loading adds what the store has not seen. It does not undo later deletions or edits, which is why going back uses a partial restore or destroys first.
- A state made before a store reset is ignored by a store that has the reset.
- A state made after a reset on another device replaces the local document. Records the resetting device had not seen are kept. If that would drop records while changes are waiting to be uploaded, the user is asked first.

### Lists without history

Files of formats 1 and 2 hold scheduled transactions as a list. A partial restore from such a list is like any other: the chosen records are written as new changes. It offers the entries that are missing here and those that differ. A list says nothing about other records, so none is shown as deleted. An entry is matched by its ID. One without a store ID, as the oldest files have, matches only a record with the same content, and otherwise counts as new.

A full restore from a list is **not reliable** with sync. Without history, sync cannot tell that the entries are older, so deleted entries can return and old versions can replace newer edits, also on other devices. The app warns about this. If current data is available through sync, the list is better left out.

## File format

- The file is gzipped with `CompressionStream` (`.json.gz`), before it is encrypted. Encryption and compression are detected from the content (magic bytes), not the file name. Plain JSON is accepted.
- Both transaction stores, and the shared settings, are saved as Yjs state.
- A [signed](#signed-files) file, from format 3 on, says when it was made (`createdAt`; a snapshot says it in `snapshot`) and ends with one more member, `,"signature":{"publicKey":…,"sig":…}}`. The signature (ECDSA P-256 with SHA-256) covers `["cashier-file-v1", publicKey, SHA-256 of the text without that member]`. The file stays plain JSON, and nothing has to write JSON the same way twice to check it. A signature in any other form counts as wrong, so a signed file cannot be edited or reformatted.
- Credentials are an ordinary part of the content, each setting whole. Only the encryption of the whole file protects them.
- It says what it holds, so that a screen can show it. A group that is not in the file is greyed out.
- The whole file is checked before anything is written or destroyed.
- It records its format version. A file from a newer app is refused. Where a browser cannot share gzip files, Share sends plain JSON.
- Formats 1 and 2 are released and stay readable. Format 3 is not released, and may change until it is.

### Encrypted form

```text
"\0CBF1" | lock (1) | iterations (4, big-endian) | salt (16) | IV (12) | ciphertext and tag
```

The key is derived with PBKDF2-SHA256, and the gzipped content is encrypted with AES-256-GCM. The lock is 1 for the security key and 2 for another passphrase. Everything before the IV is authenticated with the content. A wrong key and a changed file cannot be told apart.

### Version modules

Each format version is read by its own module, which keeps the history visible and avoids version checks spread through the code. Writing and applying exist once.

```text
services/backup/
  index.ts       decrypt, decompress, detect the version, choose the reader
  envelope.ts    the encryption of a whole file
  signature.ts   signing a file, and telling who signed one
  model.ts       the data a restore works with
  secrets.ts     secret fields, and the encrypted credentials of format 2
  readers/       one module per format version: validate and convert (shared checks in common.ts)
  rules.ts       what a backup does with each setting
  write.ts       writes the latest version only
  apply.ts       restore logic for all versions
```

- A reader keeps its own definition of its format and does not depend on the current key lists.
- The model holds both the individual secret fields of version 2 and whole connections. Version 2 secrets keep the connection-matching rule.
- Only settings that are credentials by the current rules are restored as credentials. Current safety rules apply to all versions.
- Each version has a fixed sample file in the tests (`tests/data/backup/`). A released version's sample is never edited or regenerated.

### Restoring older files

- Without the passphrase, or with a wrong one, the rest of a file that encrypts only its credentials can still be restored, and the result says so.
- An empty settings list is not restored.
- Formats 1 and 2 hold the WebDAV connection, the card periods and the skipped price providers among the shared settings. Their readers move these to This device, the WebDAV password with its connection. A file without This device then has one with only these, from no known device.
- The same keys are device settings, which sync never takes into the shared settings.
- Trusted devices are added: none is overwritten, and a removed device is not brought back. `fileSyncInitializedAt` is removed from added ones, as the file-sync baseline it refers to is not restored. With it, pairing would never create the baseline again.
- An old file can trust a device that was removed later. A new device does not know until it receives the removal.
- Missing tracked secrets are recorded, and the configuration pages mark them as required.

## Preventing omissions

1. **Every key has a backup rule**: plain, whole-value secret, secret fields, or excluded. The lists are generated from the rules. The rules are typed against all declared keys, so `npm run typecheck` fails when a key has none.
2. **Only declared keys can be written.** `set()` accepts the declared key types, plus `importer.${string}` for shared settings. Shared `set()` refuses declared device keys, as some of those also start with `importer.` and hold credentials.
3. **Unsafe reads are obvious.** The read that returns everything is named `getAllWithSecrets()`: it is not used unless the secrets are needed.

The types cannot detect a new secret inside an existing object, so the importer configs carry a comment and tests (`tests/unit/importerConfigSecrets.test.ts`).

## Limits

These are in the help pages too: [History](help/history.md#limits), [Destroy Stores](help/settings.md#destroy-stores) and [Encryption in remote storage](help/storage-encryption.md).

- History misses what was created and deleted between two snapshots. For important transactions, the Beancount files in Git are the final history.
- Copies in one storage account are lost with the account or the security key, and whoever can delete in the storage can delete the history. Several devices, channels and saved files are the safety net.
- Without sync, history elsewhere or a saved file, destroyed or lost data cannot be recovered. With Peer Sync only, another device can send back just what it has, when it is online.
- Data and credentials on a device are not encrypted.

## What is built

### Built

- delta sync for the two transaction stores and the shared settings, with S3 and WebDAV
- one folder library for S3 and WebDAV, with the same layout, and Beancount file sync over it
- the folder interface (list, get, put, delete) implemented for OPFS, for later use by history
- one Devices page for all channels: trust, last activity and where each has data
- the encryption choice per channel, the marker, conversion, storage made earlier, and the pause on lost or replaced storage
- destroy, and delta sync after it
- backup file format 3 with groups, encryption of the whole file and all stores as saved state; formats 1 and 2 read
- restore of This device and the credentials; a set security key is kept
- checks on incoming shared settings; the offer to trust, and the question when settings meet
- conflict detection for Beancount files
- pairing by invitation with approval; introductions
- the script that reads files of the built formats
- the security key: set, enter, replace, forgotten (erase this device); asked before exporting credentials and changing a connection's address
- keeping sync complete after a removal, and **Remove** with the security key and its storage clean-up
- reading past missing files, the notice about them, and repairing the storage
- signing out a removed device, and joining again after a removal
- shared settings without secrets or the settings of one device
- shared settings as a CRDT document on the device, and destroying it
- status and Sync now for all the data of a channel; the same page for S3 and WebDAV
- the upload queue: indicator, preview, delay, tries on leaving, reconnect and start, and retries
- the notification bell, with one list of what is pending
- history on the device: automatic, safety and manual snapshots, Keep, removal, and the History screen
- copies of the history in the channels, their conversion, and downloading one from the History screen
- signed files and snapshots; the browser says who signed one, warns, and refuses a wrong signature
- the browser for every source, with Initialize, partial restore and full restore of the three synced stores, and **Initialize all**
- joining a device: sending the chosen connections, the security key and the trusted devices, loading from storage or the peer, and the ways in onboarding
- looking at a listed device: opening a peer, and the check of its unmerged records in storage

### Not built

Nothing of the design. The later ideas — a directory on the computer's disk as a channel, the invitation link as a QR code, opening a listed device's unmerged records in the browser — are under **Later** in the [project plan](projects/2026-11-28_backup-consolidation.md).
