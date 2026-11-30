# Devices

The **Devices** page lists your devices for all the channels: WebDAV, S3 and [Peer Sync](/help/peer-sync). Open it from the menu, from the [Sync](/help/sync) page or from a channel's page.

It shows this device first, then the devices you trust, then others that have something in your S3 bucket or WebDAV folder. Names are only labels and two devices can have the same one, so tell them apart by the **fingerprint** after the name. Each browser is a separate device.

## What an entry shows

- **Last activity** is the latest time this device knows of: when the other one wrote something to the bucket or folder, or was connected through Peer Sync.
- **S3** and **WebDAV** say what the device has there: changes to the shared settings, the working set or the scheduled transactions, its list of Beancount files, and its [history](/help/history) snapshots. This device is listed with its own too. **No data of its own now** means that it uses the storage, but none of its files are left: uploaded changes are folded into a common copy from time to time.
- **Peer Sync** says whether a trusted device is in your sync group, and whether it is online now. Peer Sync keeps no files.

The page reads the bucket and the folder when you open it, and when you tap the refresh button. If one cannot be reached, the page says so, and what the devices have there is missing from the list. The trusted devices are listed without a connection too. Names of devices you don't trust yet need the storage to be opened, which can take your [security key](/help/storage-encryption).

## Trust

Only what trusted devices uploaded or send is merged into your data. Tap **Trust** on a device you recognise, after checking its fingerprint on that device. **Replace** appears when a device you trust has a new identity.

If other devices have uploaded shared settings, trust at least one of them, or yours are not synced. See [Sync](/help/sync).

You can **Rename** a trusted device. This changes its name on this device only; the name it announces is shown below yours. **Read-only** keeps a device on the list, but ignores its data.

## Looking at a device

Before you decide what to do with a device, you can look at what it has that may not be here. Looking changes nothing, neither here nor there. An entry offers what is possible:

- **Open** shows the current data of a trusted device that is online through Peer Sync, as in [Restore](/help/backup). It shows **every difference** between the two devices. A record shown as changed or deleted may be newer **here**, so bringing it back can restore an old value.
- **Check for unmerged records** counts the records the device changed that are not merged here, in its files in S3 and WebDAV. It also works for a device you don't trust. It offers no records to pick: to take them all, trust the device and sync.

The check only counts changes that are still in the device's own files. Changes folded into the storage's common copy no longer say who made them, so **none does not mean that everything the device ever had is here**. If its files are missing or cannot be read, or the storage cannot be opened, the check says that it cannot tell.

A device with neither offers nothing. Its snapshots are on the [History](/help/history) screen, if the storage has copies.

## Removing a device

Use **Remove** for a device that is lost, stolen, replaced or no longer used. It works for any device on the list except this one, trusted or not, also for one that no longer syncs.

Before anything happens, Cashier says what would be lost:

- records the device uploaded that are **not merged here**. Removing does not merge them. To keep them, cancel, trust the device if needed, and sync first. Records that another device has already merged stay.
- its [history](/help/history) snapshots in the bucket and folder, which are deleted.

If something cannot be checked, for example without a connection, it says so, and you can remove the device anyway. Peer Sync keeps no files, so with only Peer Sync there is nothing to check.

Removing asks for your [security key](/help/storage-encryption). Then:

- this device stops trusting it, and your other devices do too once they hear of it: nothing is merged from it or sent to it
- its changes, its list of Beancount files and its snapshots are deleted from S3 and WebDAV. The Beancount files stay, as your devices share them
- your other devices each check at their next sync that the storage still has all their data, and upload what it lacks, so that the storage stays complete

## On the removed device

The removed device **signs out** when it learns of the removal. It does so the next time it goes to your S3 bucket or WebDAV folder, before it uploads or downloads anything. Through Peer Sync, it signs out only if a device it trusts tells it.

- It removes **all its saved credentials**: those of S3, WebDAV, the proxy and TURN servers, API keys, bank and broker tokens and sessions, the [security key](/help/storage-encryption) and the sync group. Addresses and other connection details stay.
- It keeps its data, and what it needs to recognise your security key.
- Its [notifications](/help/home) say which device removed it.

A device can be removed by one it has never trusted, such as a new phone that replaces your only, lost one. So **anyone who can write to your storage can sign a device out**. A bucket or folder that is empty, replaced or unreachable never does.

**Signing out is not a way to erase a device.** It cuts off an ordinary thief, but not one who keeps the device offline, copies its secrets or deletes the removal from the storage. If the device was lost or stolen, **change the storage credentials** at your provider. If you suspect a targeted attack, change your security key too. A device that can no longer reach the storage cannot learn of the removal, so it does not sign out once you have changed the storage credentials.

To use a removed device again, enter its secrets again. A removal made before that no longer signs it out. Then, on each of your other devices, pair with it again, or tap **Trust** if it is on the list. It joins like a new device, and what it changed while it was away is synced too.

The device that did the removal puts a note of it in your S3 bucket and WebDAV folder. When you approve the removed device again, the note is deleted at the next sync of the device you approved it on. Your other devices don't copy the note elsewhere, so a device signs out through a folder only if the removing device could write to it.

## Data still to delete

If S3 or WebDAV cannot be reached, the device is removed all the same, and deleting its data stays **pending**. [Sync now](/help/sync) and uploads try again, and so does **Try again** on this page, also with automatic upload off. If you trust the device again meanwhile, its data stays.

**Stop trying** gives up: the device stays removed, and what is left stays in the storage. You need it when this device no longer has that connection.
