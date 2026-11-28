#!/usr/bin/env python3
# /// script
# requires-python = ">=3.10"
# dependencies = ["cryptography", "pycrdt"]
# ///
"""Read a Cashier backup file on your computer, as readable JSON.

Shows what the file holds: decompresses it, decodes the working set and the
scheduled transactions (saved as Yjs state), turns the settings' JSON text into
JSON, and, with --credentials, decrypts the credentials. It works offline and
does not change the backup file.

Usage:
    uv run scripts/read_backup.py backup.json.gz                  # print
    uv run scripts/read_backup.py backup.json.gz -o readable.json
    uv run scripts/read_backup.py backup.json.gz --credentials    # asks for the passphrase

The passphrase is asked for, so that it does not end up in the shell history.
When the input is piped, it is read from the first line instead.

The output is not encrypted. With --credentials it holds your passwords, keys
and tokens in plain text: keep it out of Git and synced folders, and delete it
when you are done.

Reads backup formats up to 3 (see src/lib/services/backup/). Format 3 is not
released yet, so this script has to follow when the format changes. It shows
the records as they are in the file, not their history, and is not a restore.
"""

import argparse
import base64
import binascii
import getpass
import gzip
import json
import sys
from pathlib import Path

from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.pbkdf2 import PBKDF2HMAC
from pycrdt import Doc, Map

NEWEST_VERSION = 3
# The stores in the file, and the name of the Yjs map that holds each one's records.
STORES = {"workingSet": "xacts", "scx": "scx"}
GZIP_MAGIC = b"\x1f\x8b"


class BackupError(Exception):
    pass


def load(path: Path) -> dict:
    data = path.read_bytes()
    if data[:2] == GZIP_MAGIC:
        data = gzip.decompress(data)
    backup = json.loads(data.decode("utf-8-sig"))
    if not isinstance(backup, dict):
        raise BackupError("Not a Cashier backup.")
    return backup


def plain_numbers(value):
    """Yjs hands whole numbers back as floats at times: write 5, not 5.0."""
    if isinstance(value, float) and value.is_integer():
        return int(value)
    if isinstance(value, dict):
        return {key: plain_numbers(item) for key, item in value.items()}
    if isinstance(value, list):
        return [plain_numbers(item) for item in value]
    return value


def read_store(state: str, map_name: str) -> list:
    doc = Doc()
    doc.apply_update(base64.b64decode(state, validate=True))
    records = doc.get(map_name, type=Map).to_py() or {}
    return [plain_numbers(records[key]) for key in sorted(records)]


def parse_json_text(text):
    if not isinstance(text, str):
        return text
    try:
        return json.loads(text)
    except json.JSONDecodeError:
        return text


def readable_settings(settings: list) -> dict:
    return {entry["key"]: parse_json_text(entry["value"]) for entry in settings}


def decrypt_credentials(block: dict, passphrase: str) -> dict:
    """The block is encrypted as in src/lib/services/s3Crypto.ts."""
    params = block["params"]
    key = PBKDF2HMAC(
        algorithm=hashes.SHA256(),
        length=32,
        salt=base64.b64decode(params["salt"]),
        iterations=params["iterations"],
    ).derive(passphrase.encode("utf-8"))

    data = base64.b64decode(block["data"])
    # [1 byte format version][12 bytes IV][ciphertext and GCM tag]
    if len(data) < 29 or data[0] != 1:
        raise BackupError("The credentials are damaged, or their encryption is newer.")
    try:
        plain = AESGCM(key).decrypt(data[1:13], data[13:], None)
    except InvalidTag:
        raise BackupError("Wrong passphrase, or the credentials are damaged.") from None

    entries = json.loads(plain.decode("utf-8"))
    return {name: parse_json_text(value) for name, value in entries.items()}


def ask_passphrase() -> str:
    if sys.stdin.isatty():
        return getpass.getpass("Backup passphrase: ")
    return sys.stdin.readline().rstrip("\r\n")


def to_readable(backup: dict, with_credentials: bool) -> dict:
    result = dict(backup)
    block = result.pop("secrets", None)

    # Formats 1 and 2 hold the scheduled transactions as a list, which stays as it is.
    for section, map_name in STORES.items():
        if isinstance(result.get(section), str):
            result[section] = read_store(result[section], map_name)

    if isinstance(result.get("settings"), list):
        result["settings"] = readable_settings(result["settings"])

    device = result.get("device")
    if isinstance(device, dict) and isinstance(device.get("settings"), list):
        result["device"] = {**device, "settings": readable_settings(device["settings"])}

    if with_credentials:
        if block is None:
            print("This file holds no credentials.", file=sys.stderr)
        else:
            result["secrets"] = decrypt_credentials(block, ask_passphrase())
    elif block is not None:
        result["secrets"] = "encrypted; use --credentials to decrypt"

    return result


def main() -> int:
    parser = argparse.ArgumentParser(description="Read a Cashier backup file as readable JSON.")
    parser.add_argument("file", type=Path, help="the backup file, compressed or not")
    parser.add_argument("-o", "--output", type=Path, help="write to a new file instead of printing")
    parser.add_argument("--credentials", action="store_true", help="also decrypt the credentials")
    args = parser.parse_args()

    try:
        backup = load(args.file)
        version = backup.get("version")
        if isinstance(version, int) and version > NEWEST_VERSION:
            raise BackupError(f"Backup format {version} is newer than this script reads.")
        readable = to_readable(backup, args.credentials)
        text = json.dumps(readable, indent=2, ensure_ascii=False) + "\n"

        if args.output:
            # "x": an existing file, such as the backup itself, is never overwritten.
            with args.output.open("x", encoding="utf-8", newline="\n") as out:
                out.write(text)
        else:
            sys.stdout.reconfigure(encoding="utf-8")
            sys.stdout.write(text)
    except BackupError as error:
        print(error, file=sys.stderr)
        return 1
    except FileExistsError:
        print(f"{args.output} exists already; it was not overwritten.", file=sys.stderr)
        return 1
    except (OSError, EOFError, KeyError, TypeError, ValueError, binascii.Error) as error:
        print(f"Could not read the backup: {error!r}", file=sys.stderr)
        return 1

    if isinstance(readable.get("secrets"), dict):
        print("Warning: the output holds your credentials in plain text.", file=sys.stderr)
    return 0


if __name__ == "__main__":
    sys.exit(main())
