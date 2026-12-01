# Backup Consolidation

Tasks and progress. The design, i.e. what happens to which data and why, is in [backup.md](../backup.md). When a task changes the design, update that document too.

Each step includes its tests, and the help pages for what it changes.

## Decisions needed

- [x] **This device in sync** (step 8): not synced.
- [x] The design of sync, history and restore (step 8).

## Release and format version

Nothing is deployed until the project is done. So there is **one new format, version 3**. Step 3 starts it and step 6 completes it. Until the release it may change freely, and files made with unfinished versions need not stay readable. Only the released versions, 1 and 2, must still restore.

## Step 1: destroy and the delta sync fix

Done, committed in `c820bef2`.

- [x] `CrdtDocStore.destroy()` and `destroyLocalStore()`
- [x] Delta sync rebuild after destroy, with unit tests (`tests/unit/destroyStore.test.ts`)
- [x] Destroy in Settings, with its confirmation dialog
- [ ] By hand, against a real S3 bucket and WebDAV folder: upload, destroy, download, edit, and check that a second device receives the edit. The unit tests use an in-memory remote store.
- [ ] By hand, the dialog: without sync, with a second tab open, and the ledger reload afterwards

## Step 2: version modules

Done. No change in behaviour. It comes before the later format changes, so that they are not made in code that is about to be split.

- [x] Sample files of versions 1 and 2, made before the refactoring (`tests/data/backup/`, checked by `tests/unit/backupSamples.test.ts`)
- [x] Split reading by version, with one writer and one apply (`src/lib/services/backup/`)

## Step 3: scheduled-transaction history in backups

Done.

Restoring the current list and then syncing can put wrong data on other devices. In a temporary test of restoring a list and then syncing, 22 of 40 runs ended with an old version and a deleted entry. With saved state, all 40 ended current.

- [x] Set the backup version to 3 (see above), with its reader
- [x] A backup saves the scheduled transactions as Yjs state, as it does the working set
- [x] Restoring saved state merges it (`importState`)
- [x] Files that hold only a list can still be restored. Their merge-only behaviour comes in step 5
- [x] Keep the warning for lists only: update the Destroy dialog and the Settings help, which now apply it to every backup
- [x] Tests: back up, destroy, restore, sync, with later edits and deletions
- [x] A damaged saved state is rejected when the file is read, before anything is written

## Step 4: safety fixes

Done.

- [x] WebDAV and Peer Sync use the safe settings export and import, also in the merge, preview and comparison views
- [x] Checks before a settings upload and import
- [x] A backup rule for every key, declared key types for `set()`, `userBookFilename` added to `SettingKeys`. The rules say what is backed up now; step 6 changes them
- [x] Rename `getAll()` to `getAllWithSecrets()`
- [x] Comments on the importer configs about secrets, with tests (`tests/unit/importerConfigSecrets.test.ts`)
- [ ] By hand: upload, diff, preview and download settings over WebDAV, and pull and merge them over Peer Sync — superseded by step 11b's tests by hand: the settings no longer sync as a file, and the diff and preview pages are gone

## Step 5: restore fixes

Done. For older files too.

- [x] Restoring shared settings rejects an empty list, as a sync import does, so that it cannot erase the settings. Invalid entries and duplicate keys are rejected too, before anything is written
- [x] Warn on the restore page that scheduled transactions from a list can undo newer changes after a sync
- [x] Update the e2e tests in `tests/e2e/backup-restore.spec.ts` that relied on a list replacing the records, and add one for destroy and restore
- [x] Merge only; lists add the missing entries and delete nothing
- [x] Destroy on the restore page, reusing the dialog. The file selection moved from a modal onto the page
- [x] Preview of added, changed and deleted records; report a restore that adds nothing
- [x] Remove `fileSyncInitializedAt` from restored trusted devices
- [x] Record the previous device only on a device that has never synced
- [x] Fix: adopting a reset dropped unseen records whose Yjs client had also written records the resetting device had seen. This affected sync too
- [ ] By hand: the restore page on a phone, with an older file and with a current one — covered by step 17's test by hand, as the restore page is now the browser

## Step 6: consolidated format

Done, except for the test on a phone.

- [x] The four groups, with Credentials independent of the others
- [x] Whole connections; whole-value secrets; the proxy becomes one setting, with a migration
- [x] The missing settings and credentials
- [x] The whole-value secret rule, and the rules of the keys that start to be backed up
- [x] No folder names; notification permission rule
- [x] Update the older comments that say credentials are never exported
- [x] Compression, and measure what it saves: a nearly empty backup went from 2.7 KB to 1.4 KB (52%); with 300 made-up, repetitive transactions, from 125 KB to 16 KB (13%). Real data will likely compress less than the latter
- [ ] By hand: test sharing a compressed file on a phone
- [x] Recognize compression, encrypted credentials and contents; grey out what a file lacks
- [x] A sample file of version 3, once the format is final

## Step 7: onboarding and documentation

Done, except for the test on a phone.

- [x] **Restore from backup** in onboarding, with an e2e test
- [x] Restore warnings and explanations in the help pages
- [x] Review the design document against what was built
- [x] Remove the separate backup and restore of scheduled transactions (a JSON list, whose restore replaced the whole store). Its menu now opens the Backup page
- [x] Shared settings can be left out of a backup and of a restore, like the other groups
- [ ] By hand: restore from onboarding on a phone — covered by step 17's "**Initialize all** from onboarding, also on a phone"

## Step 8: design of sync, history and restore

Done. After backup was consolidated, the scope grew from aligning sync with backup to combining sync, history and restore. The goals and the decisions are in the design, [backup.md](../backup.md). Steps 9 to 20 build it.

- [x] Wording: backup and sync are told apart, and the data has the same names everywhere, with a help page for Sync
- [x] The design in backup.md
- [x] A script that reads a saved file on the computer (`scripts/read_backup.py`). Run by hand on the sample files of formats 1 to 3, with a right and a wrong passphrase. It has no automated test
- [x] The steps below

## Building the design

- Each step is meant for a conversation of its own: "Read `doc/backup.md` and this plan, then do step N."
- A step leaves the app working. It includes its tests, the help pages for what it changes, and the table "What is built" in the design.
- The order follows what each step needs. A step lists what it depends on when that is more than the step before it.
- Nothing is deployed until all steps are done (see [Release and format version](#release-and-format-version)). Until then fixes reach nobody, so releasing earlier would need a decision on the unfinished format.
- Some tests by hand in steps 1 to 7 concern screens that these steps replace. Do them only where the screen stays.
- If building shows that the design is wrong or incomplete, ask, then change the design.

## Step 9: removal keeps sync complete

Done. First, as it was the one part of the design that had only been tried with Yjs alone ([design](../backup.md#keeping-sync-complete)). It works with delta sync, with two changes: the removing device uploads its whole state too, and a new snapshot is always named after the newest one. No screens change.

- [x] Remove a device's objects without merging them: first publish a snapshot of what this device holds (`DeltaSync.removeDevice`). Nothing calls it yet; step 18 does
- [x] On learning of a removal, upload the whole state once as an ordinary delta, once for each removal, store and remote, also after a restart. The removals are those of the `revocations` table, so the current eviction causes it too
- [x] Tests with the in-memory remote store (`tests/unit/removeDevice.test.ts`): a new device gets everything a remaining device had merged, including an edit of a removed device's record and the changes made after it
- [x] Tests: the new device downloads before the remaining one has uploaded, restarts, and still ends complete; two remaining devices that merged different things; compaction and a rebuild after destroy in between
- [x] Fixed a test in `tests/unit/deltaSync.test.ts` that failed at random

## Step 10: shared and device settings

Done.

- [x] Move the WebDAV connection to the device settings, with a migration; change the backup rules. Formats 1 and 2 still restore it
- [x] Move which account groups are collapsed to the device settings
- [x] Review the other shared settings that may belong to a device. Moved: the card periods and the skipped price providers. Kept shared: the report filters and all the rest
- [x] Leave the moved keys out of a settings list that sync brings in
- [x] Tests: the migration (`tests/unit/deviceSettingsMigration.test.ts`), and that no shared setting holds a secret. The v3 sample was changed to match, as format 3 is not released
- [ ] By hand: on a device with data, check after the update that WebDAV still syncs and that collapsed groups and card periods are unchanged

## Step 11: shared settings as a CRDT document

[Design](../backup.md#shared-settings). Split in two, each leaving the app working.

### Step 11a: the document

Done. The settings still sync as a file, as before.

- [x] A settings store with one record for each setting; writing the same value makes no change. It passes changes to other open tabs, and takes no device setting
- [x] Each device converts its settings, at first use (`storage/settingsStoreRegistry.ts`)
- [x] Backup, restore and onboarding work with the new store. A restore overwrites and deletes nothing
- [x] Destroy of the shared settings, in Settings and on the restore page (decided while building: it is how to get a clean restore)
- [x] Tests: the store, the conversion, restore and destroy (`tests/unit/crdtSettingsStore.test.ts`)
- [ ] By hand: on a device with data, check after the update that the settings are all there, also after a restart
- [ ] By hand: change a setting with two tabs open; destroy the shared settings, then restore them

### Step 11b: sync

Done. The settings sync like the other two stores, and `settings.json` is no longer written or read. A copy left in a bucket or folder stays there, unused.

- [x] Delta sync (S3 and WebDAV, including object names), Peer Sync and the record preview cover it. The automatic upload too
- [x] Delta sync never resets the settings document. The checks on incoming settings stay: an empty or invalid list changes nothing, and no device setting is taken. An incoming change with a device setting is refused as a whole
- [x] The question when separately made documents first meet (`sync/settingsQuestion.ts`), with its own check before the first upload
- [x] When no device that uploaded the settings is trusted, an offer to trust one, then the comparison (`sync/trustRequest.ts`). A device without settings of its own does not wait
- [x] The app no longer writes settings by itself: the Account Groups page, the Settings page (also on Save, which writes what was changed) and the file patterns of the import pages
- [x] Destroy goes through `destroyLocalStore()`; the dialog's texts are the same for all stores, apart from the book file and the question
- [x] After a destroy and a restore from a list, the question compares with what the storage holds, this device's own uploads included
- [x] File sync of `settings.json` removed, with the S3 settings diff page and the WebDAV diff and preview pages
- [x] The display settings are loaded again when changes come in
- [x] Tests: `tests/unit/settingsSync.test.ts`. Peer Sync is tested at the level of the store, without a connection
- [x] Fix: a change made before delta sync attached could be left out of every upload, once a later one was captured. This affected all stores
- [x] Fixes: Sync now over Peer Sync covers all three documents, as does its check; S3 no longer records a sync as finished while the settings wait
- [ ] By hand: two devices with different settings over a real S3 bucket, a WebDAV folder (also encrypted) and Peer Sync: the question, "Later", the choice, and that the values are equal afterwards
- [ ] By hand: set up a new device against S3 and WebDAV with nothing trusted: the offer to trust, the names and fingerprints, then the question
- [ ] By hand: change a setting with automatic upload on; destroy the shared settings and get them back

## Step 12: security key

Done, apart from what steps 18 and 19 use it for.

[Design](../backup.md#security-key).

- [x] Set and enter the key, with a minimum of 12 characters; save the key as a credential and a slow, salted hash of it (`services/securityKey.ts`)
- [x] One dialog that asks for it (`SecurityKeyDialog.svelte`), used from the Settings page to set and to change the key (replacing needs the current one, asked first)
  - [x] Used before exporting credentials (`sync/backup-file`, each time) and before changing a connection's address (WebDAV URL; S3 endpoint, bucket or folder). Done with step 13
  - [ ] Sending credentials and removing a device use it in steps 18 and 19, as planned
- [x] The notice when it is set or changed (Settings page)
- [x] A forgotten key: erase the device (`EraseDeviceDialog.svelte`, `services/eraseDevice.ts`) — clears every device setting, credentials included; the shared settings and transaction stores are untouched
- [x] The settings JSON editor shows no secrets: it only ever read and writes the shared settings (`settings.getAllWithSecrets()`), which hold no credentials by design; the security key and its hash are device settings, so they never appear there
- [x] Tests: the hash, the gate (wrong current key, no key set yet), replacing a key needs the current one, erasing (`tests/unit/securityKey.test.ts`)

## Step 13: one library for the folders

[Design](../backup.md#channels). Done, except for the test by hand. The code is in `src/lib/services/folder/`.

- [x] A folder interface (list, get, put, delete) for WebDAV and OPFS (`services/webdavRemoteStore.ts`, `storage/opfsRemoteStore.ts`), matching the `RemoteStore` S3 already implements
- [x] WebDAV has the layout of S3, in directories: the protocol key is the object's real path (`crdt/<kind>/<name>`, `devices/<id>.json`, `revocations/<id>.json`), with parent directories created on write (MKCOL). **Decided with the user: existing WebDAV folders do not need to keep working** under the old flat `cashier-<kind>-<name>` names; such a folder is re-initialized once every device has moved to this layout
- [x] Tests: `tests/unit/webdavRemoteStore.test.ts` (directory creation, recursive listing, legacy key), `tests/unit/opfsRemoteStore.test.ts`
- [x] File sync of Beancount files works on the interface, also over WebDAV. The review page and the conflicts card are shared by both channels. The WebDAV home-card and hub **Sync now** does not cover the files yet (step 14)
- [x] The encryption choice for each channel, on by default, with the security key; the marker in the folder; the header that names the key of each encrypted file; the dialog for what has to be decided (`StorageDialog.svelte`). Files are not compressed in remote storage
- [x] Storage made earlier with its own passphrase; the separate passphrase settings are removed. An S3 passphrase saved here is kept aside until the bucket has been opened with it
- [x] Changing the choice or the key converts the files, and goes on after an interruption. Other devices follow the marker, wait while it converts, and ask before writing readable data
- [x] Lost, replaced or empty storage: pause, ask, and discard the channel's saved progress when initializing it again
- [x] Tests: both providers through the same tests, with conversion, interrupted and with two keys, a device with an old key or choice, lost storage, storage made earlier and file sync (`tests/unit/folderStorage.test.ts`, which replaces `webdavEncryption.test.ts`)
- [ ] By hand, with a real S3 bucket and WebDAV server: new, encrypted and readable; encrypt and decrypt with files present; change the security key with a second device; Beancount files over WebDAV with a conflict and a deletion; empty the storage and reconnect
- [ ] By hand: open a bucket made by the earlier version, with its passphrase as the security key and with another one
- [ ] By hand: the security-key question before saving credentials (also **Share** on a phone) and before changing an address

## Step 14: status, Sync now and the upload queue

[Design](../backup.md#upload-queue). Done, except for the test by hand.

- [x] A channel's status and **Sync now** cover all it carries. Sync now transfers Beancount files in both directions on S3 and WebDAV, deciding the direction for each file; with Peer Sync it pulls the newer ones, but no longer mirrors a deletion without asking
- [x] The same options, names and order on the channel pages. S3 and WebDAV share the page with S3's rows (`FolderSyncPage.svelte`) and the record review, which WebDAV lacked. Peer Sync got **Sync now**. **Decided with the user:** the earlier WebDAV checkbox layout is kept, unused, in `WebDavCheckboxSync.svelte`, in case the rows do not work out when tested
- [x] Waiting changes are shown and can be previewed and uploaded. A preview of deletions: Yjs keeps only a deleted record's ID. **Decided with the user:** it shows as **Deleted record**, with no extra state
- [x] An automatic upload setting for each channel; the delay of 2 minutes, which can be set; tries when leaving the app, on reconnect and at start; retry. **Decided with the user:** one delay for all channels, and Beancount files are not in the queue (`services/uploadQueue.ts`)
- [x] The notice of a successful upload, which clears itself
- [x] Tests: status for each kind of data (`tests/unit/channelStatus.test.ts`); the queue across a restart and while offline (`tests/unit/uploadQueue.test.ts`, which replaces `webdavAutoBackupService.test.ts`)
- [x] Fixes: a failed upload could leave every earlier deletion in the saved queue; a change made during an upload could save the queue without what was being sent, which was lost if the app closed then
- [ ] By hand, with S3 and WebDAV: the WebDAV page's rows (then delete `WebDavCheckboxSync.svelte`, or go back to it); Sync now with changed, conflicting and deleted Beancount files; the preview offline; an upload on leaving the app on a phone, and what is still waiting afterwards; Sync now over Peer Sync with a file deleted on the other device

## Step 15: saved files

[Design](../backup.md#saved-files). This completes format 3. Done, except for the test by hand.

- [x] Encryption of the whole file (`services/backup/envelope.ts`); credentials need it; the security key by default, or another passphrase. **Decided with the user:** encryption is on at first, also without credentials. The destroy dialog's backup is not encrypted, and says so
- [x] The shared settings as Yjs state; the security key among the credentials; **This device** stays optional. Restoring it must not replace a set key without the current one, or the storage would stop opening: a restore keeps a set key and its hash, and it is changed in Settings
- [x] **Decided with the user:** until step 17, a restore loads the saved state into shared settings that hold nothing, and otherwise writes the values as new changes
- [x] Take `webdav-encryption` out of the format 3 reader; it is no longer written
- [x] The names `.json`, `.json.gz` and `.json.gz.enc`; the app goes by the content
- [x] Formats 1 and 2 still restore. The samples of format 3 were made again, as the format was not released: `v3.json.gz.enc`, encrypted with the credentials, and `v3.json.gz` without
- [x] Update `scripts/read_backup.py`, with a test of it against the samples (`tests/unit/readBackupScript.test.ts`, skipped without `uv`)
- [x] Tests: encrypted files, the security key on restore, the settings state (`tests/unit/backup.test.ts`); an encrypted backup in `tests/e2e/backup-restore.spec.ts`
- [ ] By hand: save and share each kind of file on a phone. A browser may refuse to share an encrypted file; the page then says to download it. Also choose each kind of file on the restore page

## Step 16: history

[Design](../backup.md#history). Needs steps 13 and 15. Split in three, each leaving the app working.

### Step 16a: history on the device

Done, except for the test by hand. The code is in `src/lib/services/history/`.

- [x] The history store in `.cashier/`: shared settings and both transaction stores, named by time and device
- [x] Automatic snapshots by changes and age, safety snapshots before the operations listed in the design, and **Save snapshot now**; the values and the two switches in the settings, which are shown on the History screen
- [x] Removal of old own snapshots, and **Keep**
- [x] The History screen, also in the menu and on the Sync page. **Decided with the user:** it only lists the snapshots; opening one comes with the browser in step 17
- [x] Tests: the rules, safety snapshots without a connection, history survives destroy (`tests/unit/history.test.ts`)
- [ ] By hand: **Save snapshot now**, also after a restart; an automatic snapshot after changes; **Delete all**, a destroy and a restore, each with its safety snapshot; Keep and the settings

### Step 16b: signed files

[Design](../backup.md#signed-files). **Decided with the user.** It changes the saved files of step 15 too, as format 3 is not released.

Done, except for the e2e tests, which have not been run since the change, and the test by hand.

- [x] Sign saved files and snapshots with the device key (`services/backup/signature.ts`). Saved files now say when they were made
- [x] The restore page says who signed a file; a security warning that can be overridden for an unknown or no signature, also for a read-only device; a wrong signature is refused
- [x] `scripts/read_backup.py` checks signatures. The samples of format 3 were signed with a key that was thrown away, with their data unchanged
- [x] Tests: each row of the table in the design (`tests/unit/fileSignature.test.ts`), the script, and the restore page in `tests/e2e/backup-restore.spec.ts`
- [ ] By hand: restore a file made on another device, before and after trusting it; share a signed file from a phone as plain JSON and restore it

### Step 16c: history in the channels

[Design](../backup.md#where-they-are). Needs step 16b. Done, except for the test by hand. The code is in `services/history/copies.ts` and `services/folder/snapshotForm.ts`.

- [x] Copying to the channels: own snapshots only, each once; download another device's when it is opened. Opening has no screen yet: `listCopies` and `downloadSnapshot` are for step 17. A downloaded one is not added to the local history. The History screen shows where this device uploaded each of its snapshots, from what it saved
- [x] **Decided with the user:** snapshots are not uploaded automatically. A waiting one shows as a pending change, in the channel's status and in the notice about uploads. **Upload now** and **Sync now** upload them. Review this in daily use
- [x] Snapshots in remote storage have the form of a saved file; converting them when the encryption or the security key changes
- [x] Removing the copies of removed own snapshots
- [x] Tests: a deleted copy does not come back, conversion, a readable snapshot in encrypted storage, a name that does not match the content (`tests/unit/historyCopies.test.ts`)
- [ ] By hand, with S3 and WebDAV: a waiting snapshot on the Sync page, the home card and the channel page; **Upload now** and **Sync now**; automatic upload leaving it; changing the security key and turning encryption off with copies present; a copy downloaded by hand and opened on the restore page

## Step 17: sources, the browser and restore

[Design](../backup.md#the-operations). [Implementation plan](../completed-projects/2026-11-29_step-17-plan.md). Done,
except for the test by hand and what is noted below. The e2e tests have not been run since the change.

- [x] One way to open a source: snapshot, saved file, remote storage, peer (`services/source.ts`)
- [x] The browser: the content of a source and its differences from this device, for the three CRDT
      sections (`SourceBrowser.svelte`)
- [x] The History screen lists the snapshots that the channels hold, those of other devices too, with where each has copies, and opens them
- [x] Partial restore, writing the chosen records as new changes
- [x] Full restore, with a safety snapshot; the warning for lists without history
- [x] Initialize, including the case where both sides have data
- [x] Replace the restore page with these. `/sync/backup-file` only creates backups; `/sync/restore`
      is in the menu, on the Sync page and in onboarding. This device and the credentials have a tab
      of their own. **Decided with the user:** a device without data gets **Initialize all**
      (`RestoreSelection.svelte`, `applyInitializeAll`), with everything the source holds ticked.
      The e2e tests were rewritten for it
- [x] Tests: bring back a deleted and an edited record, and a full restore, each followed by a sync
      with a second device; sources from before and after a store reset; files of formats 1 and 2
      (`tests/unit/restore.test.ts`); remote storage, a channel's copy of a snapshot and a peer,
      whose answers are faked at the wire (`tests/unit/sourceChannels.test.ts`); the browser's
      warning and **Select all** (`tests/components/sourceBrowser.test.ts`)
- [x] Fixes in the browser: the security warning for an unverified origin was missing; no safety
      snapshot before a partial restore; a section that storage or a peer lacks showed everything as
      deleted; lists without IDs could restore another entry than the chosen one; **Destroy and load**
      destroyed twice and reloaded the ledger while loading; the shared settings of formats 1 and 2
      were not offered
- [x] A partial restore from a scheduled-transaction list offers the entries that differ here too,
      matched by ID (`CrdtScxStore.changedBy`)
- [ ] By hand: open a snapshot, remote storage and a peer from History, S3/WebDAV and Peer Sync;
      bring back a deleted record; a full restore; Initialize on a device with no data; **Initialize
      all** from onboarding, also on a phone; This device and credentials from a file

## Step 18: devices, removal and signing out

[Design](../backup.md#devices). Needs steps 9, 12, 13 and 16.

- [x] One Devices page for all channels, with last activity and where each device has data (`/sync/devices`, `services/devices.ts`, `tests/unit/devices.test.ts`). It takes the place of Trusted Devices and of the lists on the S3 and WebDAV pages
- [ ] By hand, with S3 and WebDAV: the Devices page, also offline and with a device not yet trusted; **Compact now** on the WebDAV page
- [x] **Remove**, part a, without screens (`services/removal.ts`, `tests/unit/removal.test.ts`): the signed record, deletion in all storage without merging, pending when unreachable and tried again by **Sync now** and the upload queue. It removes untrusted devices too. A new removal replaces the record in the storage
- [x] **Remove**, part b: the security key, the confirmation about unmerged records and snapshots (also when that cannot be checked), and one **Remove** on the Devices page, which replaces Remove, Evict, removing unseen devices and **Delete WebDAV files**. What is pending is shown there, with **Try again** and **Stop trying**. **Trust** now ends a removal, which was passed on to others before. Tests: `tests/components/removeDeviceDialog.test.ts`, `tests/unit/removal.test.ts`, `tests/unit/removeDevice.test.ts`
- [ ] By hand, with S3 and WebDAV: remove a device with unmerged records, an untrusted one with only its file list, and one while offline, then **Try again**; check on a second device that it learns of the removal
- [x] Signing out, checked before every upload and download (`services/signOut.ts`, in `openFolder`). It also removes what `storage-state:*` holds of passphrases, and `s3-earlier-passphrase`. The removing device publishes its device record, which the removed one needs to check the signature. Over Peer Sync, only a trusted device can sign a device out
- [x] Tests of signing out (`tests/unit/signOut.test.ts`): a removal by a device that the removed one never trusted, no sign-out for missing data or unreachable storage, and entering the secrets again. Not tested: the removal over Peer Sync
- [ ] By hand, with S3 and WebDAV, encrypted and readable: remove a second device, then sync on it; the notice, the credentials that are gone, and nothing uploaded; enter the secrets again. Also with Peer Sync connected
- [x] Joining again after a removal. Devices read past missing numbers, remember them and read them if they turn up; a snapshot says which it lacks. Instead of uploading its whole state after a removal, a device compares the storage with its own data, also when files it relied on are gone, and uploads the difference as a `.repair` delta (`sync/deltaSync.ts`, `sync/numberRanges.ts`). Only the removing device writes the removal record, and a device that approves again deletes it. **Erase this device** removes credentials only, so the upload numbers stay
- [x] The notice about missing changes on the Sync page, with **Dismiss** (`services/missingChanges.ts`). Step 21 moved it to the notifications
- [ ] By hand, with S3 and WebDAV: remove a device, change something on it while it is away, approve it again and sync all; delete one delta file in the storage and check the notice, then **Sync now** on its device
- [x] Removing when the newest snapshot is signed by the removed device and this device does not trust it. `removeDevice` refuses, which stays: such a case stops with an error
- [x] Review what becomes of the notice about the previous device after a restore. **Decided with the user:** nothing is automated or destructive. The notice and the recording are removed; the user sorts the old device out with **Trust**, **Sync now** and **Remove**. A record still unanswered is dropped before it could be retired (`services/restoredDevice.ts`, `tests/unit/restoredDevice.test.ts`)
- [x] Tests: joining again and missing files (`tests/unit/removeDevice.test.ts`, `tests/unit/missingChanges.test.ts`). In delta sync only, not through the pages

## Step 19: joining a device

[Design](../backup.md#joining-a-device). Done, except for the test by hand. The e2e tests have not been run since the change.

- [x] After approval, send the chosen connections, the security key, the trusted devices and the sync group secret (`services/joinData.ts`). Approving asks for the security key. Removed devices are sent too
- [x] Initialize the new device from storage or from the peer: the join page opens either in the browser (`JoinedSources.svelte`)
- [x] The way without another device, from onboarding: **Connect to my storage** and **Restore from backup**. **Join with invite code** is there too, and the join page takes a pasted code
- [x] Fixes: on a new device, an invite link was redirected to onboarding and lost; joining saved the invite's network as a shared setting, so a new device counted as having data and had a value of its own
- [x] [Looking at a listed device](../backup.md#looking-at-a-listed-device) on the Devices page: **Open** for a trusted, online peer, and the check of its unmerged records in S3 and WebDAV (`CheckDeviceDialog.svelte`, `checkRemoval` in `services/removal.ts`)
- [x] Fix: that check, also made before a removal, could set the storage up, publish this device's record and apply removals. It now opens the storage passively, and cannot tell where it would have to write
- [x] Tests: nothing is sent before approval or in the link; what is not chosen is not sent; how what is sent is saved (`tests/unit/pairing.test.ts`, `tests/unit/joinData.test.ts`). The pages have none
- [x] Tests: looking at a device writes nothing (the storage check: `tests/unit/removal.test.ts`); the check says when it cannot tell (`tests/components/checkDeviceDialog.test.ts`). **Open** has none of its own: reading a peer is in `tests/unit/sourceChannels.test.ts`
- [ ] By hand: join a phone with a shared link, also one without data; load from the peer, and with S3 or WebDAV from the storage, encrypted and readable
- [ ] By hand: on a new device, **Connect to my storage** from onboarding, up to **Initialize all**
- [ ] By hand, with S3 or WebDAV and Peer Sync: look at a trusted online device, an untrusted one with unmerged records, and one with nothing to open

## Step 20: documentation and release

Done.

- [x] Help pages in the new terms; the limits of history in them (`doc/help/`: the limits are in `history.md`, `settings.md` and `storage-encryption.md`; the importer pages say where credentials can be)
- [x] Replace the outdated `doc/s3-sync.md`; update `doc/architecture.md`
- [x] Remove names in the code that call sync a backup, but keep stored keys that released files hold: `DeviceSettingKeys.webdavAutoUpload`/`s3AutoUpload` keep the stored `webdav-auto-backup`/`s3-auto-backup` keys that released files hold, and the `importState` option `backup` is now `relay`
- [x] Compare the design with what was built (the intro and "What is built" in `backup.md`)
- [x] The tests by hand that are still open and still apply: the open items below stay open. The ones of steps 4, 5 and 7 are covered by the tests by hand of steps 11b and 17, as their screens changed; they are marked there

## Step 21: notification bell

[Design](../backup.md#notifications). Done before steps 19 and 20, as it is more useful. Needs the
state of the upload queue (step 14). The e2e tests have not been run since the change.

- [x] A bell in the toolbar that opens one list, instead of an icon for each kind of notice (`NotificationBell.svelte`, `NotificationCenter.svelte`)
- [x] The bell is hidden when there is nothing to show
- [x] A badge counts what needs attention. A small up arrow shows waiting uploads, which can be previewed and uploaded from the list
- [x] The entries follow the current state and disappear once resolved (`services/notices.ts`, `services/noticeSources.ts`)
- [x] What was shown separately is in the list: the Home icons for validation errors and changed files, and the notices about being signed out, removed devices and missing changes, which left the Sync, Devices and Peer Sync pages. Introduced devices and pending deletions are listed too, and keep their cards. Also: failed uploads, checks and syncs, files to review, incoming changes, an old sync and due transactions
- [x] The app update moved from its popup to the list, as the popup got in the way of work. **Decided with the user.** The popup remains only for **App ready to work offline**. **Check for updates** on the About page opens the list
- [x] Tests: the entries (`tests/unit/notices.test.ts`), the bell and the list (`tests/components/notifications.test.ts`)
- [ ] By hand, also on a phone: the bell with a failed and a waiting upload; **Check files** after changing a ledger file; an introduced device; a due transaction, which goes away once entered; the notices after a removal, on both devices

## Later

- A directory on the computer's disk as a sync channel
- The invitation link as a QR code. **Decided with the user:** sharing the link is enough for now
- Opening a listed device's unmerged records from storage in the browser, to pick some, with a warning for a device that is not trusted

## Found in the current code

From reading the code; not reproduced. The step that deals with each is in brackets.

- Fixed in step 14: S3's check included Beancount files, which **Sync now** did not transfer
- Fixed in step 14: the automatic upload skipped its run when offline and scheduled no retry
- On Trusted Devices, **Remove** and **Evict** clean up a device's data in S3 only. WebDAV has its own clean-up on its sync page. Removing unseen devices leaves their data in both (18)
- An eviction is accepted only from a device that the receiver trusts (`sync/revocations.ts`), so a replacement device that the lost one never trusted cannot evict it there. Eviction removes no data or secrets (18)
- A backup with credentials, under a passphrase chosen at that moment, gives whoever can use the app all its secrets (12)
