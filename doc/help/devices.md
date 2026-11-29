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

## Removing

- **Remove** ends the trust on this device. With S3 set up, you can also delete the device's data from the bucket. What it uploaded is merged here first and kept for the other devices.
- **Evict** is for a lost or stolen device. Your other trusted devices stop trusting it too, once they hear of it. It keeps the data it has, so also change the storage credentials, and your security key, if it holds them.
- **Delete WebDAV files** deletes the device's files from the WebDAV folder. If you trust it, its changes are merged here and kept for the other devices first.
- **Remove devices not seen for 30+ days** ends the trust of all of them on this device. Their uploaded files stay.
