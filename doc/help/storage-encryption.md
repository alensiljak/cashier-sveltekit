# Encryption in remote storage

Cashier encrypts the files it uploads to S3 or WebDAV, so that whoever can read the storage, its provider included, cannot read them. The names, sizes and times of the files stay visible. This covers all of Cashier's files there, the Beancount files included.

## The choice

**Encrypt the files**, on the S3 and WebDAV configuration pages, is **on by default**. It uses your [security key](/help/settings), the same one for both. Cashier asks you to set or enter it when the storage is first used. Keep it in your password manager: without it, what is in the storage cannot be recovered.

The storage records the choice, in the file `cashier-storage.json`, and every device follows it. A new device only needs the security key.

## Changing the choice or the key

Switching encryption on or off converts every file in the storage, those of other devices included. Their content does not change. So does changing the [security key](/help/settings): the device where you change it converts each storage it has a connection to.

If a conversion is interrupted, for example by a lost connection, it continues at the next sync from the same device. Until then the other devices wait. If that device cannot finish, another one offers to **Finish here**; it may need the previous key.

After a change of the key, your other devices ask for the new one, and for the one they have.

Storage that cannot be reached when you change the key is converted when Cashier can reach it again.

## What Cashier asks

A sync that cannot go on asks what to do. **Later** leaves everything as it is, and the question comes back at the next sync. Nothing is uploaded meanwhile.

- **Security key needed**, or **Enter the key of the storage** — the storage is encrypted with a key this device does not have saved, for example because you changed it on another device. If you enter a new key here, your other storage that still has the previous one is converted to it.
- **The storage is not encrypted** — before this device uploads readable data, you have to agree. If you did not turn encryption off, someone who can write to the storage may have. **Encrypt it** converts it.
- **The storage is empty**, or **was replaced** — what this device synced with is not there any more. Check the connection first, as a wrong folder looks the same. **Use this storage** makes this device forget what it had synced there, and the next sync uploads its data again.
- **Unknown files in the storage** — it holds files but nothing that describes them. **Use this storage** keeps them, and encrypts them if encryption is on for the channel.
- **The storage is being converted** — see above.

## Storage with a passphrase of its own

An earlier version gave the S3 bucket its own passphrase. If your security key is that passphrase, the bucket is used as it is. Otherwise Cashier asks for the passphrase. If you have no security key yet and the passphrase has at least 12 characters, you can make it your security key. With another key, every file is converted.

Update Cashier on all your devices: an earlier version cannot use storage that has been taken over.

## What it does not protect

Encryption protects the files in the storage. The data and the credentials on your devices are not encrypted, and whoever can write to the storage can still delete files. Whoever learns your security key can decrypt what it locked, if they get the files.
