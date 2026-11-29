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

## Limits

- The history is on this device only. It is not yet copied to S3 or WebDAV, so it is lost with the app's data, for example when the browser's site data is cleared or the device is lost. Destroying a store or **Erase this device** keeps it.
- It is not encrypted on the device, just like the data itself.
- A record that was created and deleted between two snapshots is in none of them.
