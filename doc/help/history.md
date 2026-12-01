# History

The history holds snapshots: your data as it was at one moment. A snapshot never changes, and sync does not merge it.

The History screen lists the snapshots. **Open** shows one and lets you [bring data back](#bringing-data-back).

## What a snapshot holds

Every snapshot holds the same three things, however it was made:

- shared settings
- the working set
- scheduled transactions

The list shows how many records of each it has. A snapshot does not hold the settings of this device, trusted devices, credentials or Beancount files. A backup file can hold the first three, if you choose them.

A snapshot is signed by the device that made it, like a [Backup](/help/backup) file.

## When snapshots are made

- **Automatic:** after 30 records have changed since the latest snapshot, or after any change once it is 7 days old. Changes that arrive by sync count too. The app checks after changes and when it starts, so without changes no snapshot is made.
- **Safety:** before **Delete All** in the journal, a destroy, a restore, or a reset, also one from another device. None is made if the latest snapshot already holds the same data. If a safety snapshot cannot be saved, the operation does not happen.
- **By hand:** with **Save snapshot now**.

You can change the numbers, and turn automatic and safety snapshots off. These settings are shared by your devices.

## Bringing data back

**Open** on a snapshot shows, for the shared settings, the working set and the scheduled transactions, how it differs from this device. Opening changes nothing. The same screen opens remote storage (**Browse** on the S3 and WebDAV pages), another device (**Browse** on the Peer Sync page) and a backup file.

Each record is marked with what bringing it back would do here:

- **add** - this device does not have it
- **update** - this device has another version
- **delete** - only this device has it

Then you can:

- **Bring back selected** - makes the ticked records current, as new changes, which sync sends to your other devices. **Select all added and changed** leaves the records marked **delete** alone, so that what you added since stays. Tick one of those to delete it.
- **Destroy and load this instead...** - replaces this device's copy, with its history in the app's database. It asks for confirmation. A later sync brings the changes made after the snapshot, deletions included, so use **Bring back selected** if old values should stay current.
- **Initialize** - loads the data, where this device has none. If it has none at all, **Initialize all** loads every part at once.

A safety snapshot is saved first, unless you turned those off.

A snapshot or file that is not signed, or is signed by a device you do not trust or have set to read-only, shows a security warning. Nothing can be brought back before you accept it. See [Who made the file](/help/backup#who-made-the-file).

## Keeping and removing

Each device keeps its newest 20 snapshots, and removes older ones. **Keep** exempts a snapshot from that. It is on at first for those you save by hand.

## Copies in S3 and WebDAV

Snapshots can be copied to the S3 bucket and the WebDAV folder you sync with. This is not automatic, even with **Upload changes automatically** on. A new snapshot waits: the channel shows that something is waiting, and **Upload now** or **Sync now** uploads it. The list shows where each one was uploaded.

- A device uploads only the snapshots it made, each one once to each place. If you delete a copy there, it is not uploaded again. If you set up the storage anew from this device, all of them are.
- When the app removes an old snapshot from this device, the next **Upload now** or **Sync now** that runs removes its copy too. **Upload now** needs something waiting. An old snapshot removed before it was uploaded never gets there. If the app's data is lost, the copies stay.
- In [encrypted storage](/help/storage-encryption) a copy is encrypted with your security key. Changing the key, or turning encryption on or off, converts the copies with the other files.
- A copy is stored like a [Backup](/help/backup) file, in the `history` folder. If you download one by hand, the Restore page can open it, and asks for the security key if it is encrypted.

The list also shows the snapshots of your other devices that are in the S3 bucket or the WebDAV folder, and **Open** downloads one. It is not added to this device's history.

## Limits

- A record that was created and deleted between two snapshots is in none of them. For important transactions, your Beancount files in Git are the final history.
- Until it is uploaded, a snapshot is on this device only, and is lost with the app's data, for example when the browser's site data is cleared or the device is lost. Destroying a store or **Erase this device** keeps it.
- It is not encrypted on the device, just like the data itself.
- Copies in one storage are lost with that account or your security key, and whoever can delete in the storage can delete them. Several devices, channels and [Backup](/help/backup) files are the safety net.
- Without sync, history elsewhere or a saved file, destroyed or lost data cannot be recovered. With Peer Sync only, another device can send back just what it has, when it is online — see [Destroy Stores](/help/settings#destroy-stores).
