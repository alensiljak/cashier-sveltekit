# History

The history holds snapshots: your data as it was at one moment. A snapshot never changes, and sync does not merge it.

**For now the History screen only lists the snapshots.** Looking into one and bringing data back from it is not built yet. To keep a copy you can restore today, save a [Backup](/help/backup) file.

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

## Keeping and removing

Each device keeps its newest 20 snapshots, and removes older ones. **Keep** exempts a snapshot from that. It is on at first for those you save by hand.

## Copies in S3 and WebDAV

Snapshots can be copied to the S3 bucket and the WebDAV folder you sync with. This is not automatic, even with **Upload changes automatically** on. A new snapshot waits: the channel shows that something is waiting, and **Upload now** or **Sync now** uploads it. The list shows where each one was uploaded.

- A device uploads only the snapshots it made, each one once to each place. If you delete a copy there, it is not uploaded again. If you set up the storage anew from this device, all of them are.
- When the app removes an old snapshot from this device, the next **Upload now** or **Sync now** that runs removes its copy too. **Upload now** needs something waiting. An old snapshot removed before it was uploaded never gets there. If the app's data is lost, the copies stay.
- In [encrypted storage](/help/storage-encryption) a copy is encrypted with your security key. Changing the key, or turning encryption on or off, converts the copies with the other files.
- A copy is stored like a [Backup](/help/backup) file, in the `history` folder. If you download one by hand, the Backup page can open it, and asks for the security key if it is encrypted.

**The app cannot open copies yet.** It does not list the snapshots of your other devices.

## Limits

- Until it is uploaded, a snapshot is on this device only, and is lost with the app's data, for example when the browser's site data is cleared or the device is lost. Destroying a store or **Erase this device** keeps it.
- It is not encrypted on the device, just like the data itself.
- Whoever can delete in the storage can delete the copies there.
- A record that was created and deleted between two snapshots is in none of them.
