#!/usr/bin/env python3
# /// script
# requires-python = ">=3.10"
# dependencies = ["cryptography", "pycrdt"]
# ///
"""Read a Cashier backup file on your computer, as readable JSON.

Shows what the file holds: decrypts and decompresses it, decodes the data saved
as Yjs state (the working set, the scheduled transactions and, from format 3 on,
the shared settings) and turns the settings' JSON text into JSON. Credentials are
shown only with --credentials. It works offline and does not change the backup
file.

Usage:
    uv run scripts/read_backup.py backup.json.gz                  # print
    uv run scripts/read_backup.py backup.json.gz.enc -o readable.json
    uv run scripts/read_backup.py backup.json.gz.enc --credentials

A signed file is checked, and "signature" in the output says what was found:
which device signed it, or that the signature is wrong, as the file was changed
or damaged. A wrong one is also reported as a warning, and the script then exits
with status 2. The script cannot know whether you trust that device: compare the
fingerprint with the one Cashier shows for it.

An encrypted file is opened with what locked it, the security key or the
passphrase chosen for it; so are the credentials of a format 2 file, with their
passphrase. It is asked for, so that it does not end up in the shell history.
When the input is piped, it is read from the first line instead.

The output is not encrypted, also when the file was. With --credentials it holds
your passwords, keys and tokens in plain text: keep it out of Git and synced
folders, and delete it when you are done.

Reads backup formats up to 3 (see src/lib/services/backup/). Format 3 is not
released yet, so this script has to follow when the format changes. It shows
the records as they are in the file, not their history, and is not a restore.
"""

import argparse
import base64
import binascii
import getpass
import gzip
import hashlib
import json
import re
import sys
from pathlib import Path

from cryptography.exceptions import InvalidSignature, InvalidTag
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives.asymmetric.utils import encode_dss_signature
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.pbkdf2 import PBKDF2HMAC
from pycrdt import Doc, Map

NEWEST_VERSION = 3
# The stores in the file, and the name of the Yjs map that holds each one's records.
STORES = {"workingSet": "xacts", "scx": "scx", "settings": "settings"}
GZIP_MAGIC = b"\x1f\x8b"
# An encrypted file, as in src/lib/services/backup/envelope.ts:
# magic | lock (1) | iterations (4, big-endian) | salt (16) | IV (12) | ciphertext and tag
ENCRYPTED_MAGIC = b"\x00CBF1"
LOCKS = {1: "security key", 2: "passphrase"}
ITERATIONS_AT = len(ENCRYPTED_MAGIC) + 1
SALT_AT = ITERATIONS_AT + 4
IV_AT = SALT_AT + 16
CIPHER_AT = IV_AT + 12
MAX_ITERATIONS = 10_000_000
# A signed file, as in src/lib/services/backup/signature.ts: the JSON ends with this
# member, and the signature covers the text without it, exactly as it is.
SIGNATURE_MEMBER = ',"signature":'
SIGNATURE_TAIL = re.compile(
    r',"signature":\{"publicKey":"([A-Za-z0-9+/=]+)","sig":"([A-Za-z0-9+/=]+)"\}\}'
)
# Crockford's base32, as device IDs are written (src/lib/sync/deviceKey.ts).
BASE32 = "0123456789abcdefghjkmnpqrstvwxyz"
WRONG_SIGNATURE = "WRONG: the file was changed or damaged"


class BackupError(Exception):
    pass


def derive_key(passphrase: str, salt: bytes, iterations: int) -> bytes:
    return PBKDF2HMAC(
        algorithm=hashes.SHA256(), length=32, salt=salt, iterations=iterations
    ).derive(passphrase.encode("utf-8"))


def decrypt_file(data: bytes) -> bytes:
    damaged = BackupError("The file is damaged, or from a newer app.")
    if len(data) < CIPHER_AT + 16:
        raise damaged
    lock = LOCKS.get(data[len(ENCRYPTED_MAGIC)])
    iterations = int.from_bytes(data[ITERATIONS_AT:SALT_AT], "big")
    if lock is None or not 0 < iterations <= MAX_ITERATIONS:
        raise damaged
    passphrase = ask_passphrase(f"The file's {lock}: ")
    key = derive_key(passphrase, data[SALT_AT:IV_AT], iterations)
    try:
        return AESGCM(key).decrypt(
            data[IV_AT:CIPHER_AT], data[CIPHER_AT:], data[:IV_AT]
        )
    except InvalidTag:
        raise BackupError(f"Wrong {lock}, or the file is damaged.") from None


def device_id(spki: bytes) -> str:
    """The first 16 bytes of the SHA-256 of the public key, in base32."""
    bits = "".join(f"{byte:08b}" for byte in hashlib.sha256(spki).digest()[:16])
    return "".join(BASE32[int(bits[i : i + 5].ljust(5, "0"), 2)] for i in range(0, len(bits), 5))


def signer_of(public_key: str, signature: str, body: str) -> str | None:
    """The ID of the device whose signature of `body` this is, or None if it is wrong."""
    message = json.dumps(
        ["cashier-file-v1", public_key, hashlib.sha256(body.encode("utf-8")).hexdigest()],
        separators=(",", ":"),
    ).encode("utf-8")
    try:
        spki = base64.b64decode(public_key, validate=True)
        raw = base64.b64decode(signature, validate=True)
        key = serialization.load_der_public_key(spki)
        if len(raw) != 64 or not isinstance(key, ec.EllipticCurvePublicKey):
            return None
        # WebCrypto writes the two numbers of an ECDSA signature one after the other.
        r, s = int.from_bytes(raw[:32], "big"), int.from_bytes(raw[32:], "big")
        key.verify(encode_dss_signature(r, s), message, ec.ECDSA(hashes.SHA256()))
    except (InvalidSignature, ValueError, binascii.Error):
        return None
    return device_id(spki)


def check_signature(text: str, backup: dict) -> str | None:
    """What the signature of the file says; None for a file without one."""
    text = text.rstrip()
    at = text.rfind(SIGNATURE_MEMBER)
    tail = SIGNATURE_TAIL.fullmatch(text, at) if at >= 0 else None
    if tail is None:
        return WRONG_SIGNATURE if "signature" in backup else None
    body = text[:at] + "}"
    signer = signer_of(tail[1], tail[2], body)
    if signer is None:
        return WRONG_SIGNATURE
    snapshot = json.loads(body).get("snapshot")
    if snapshot is not None and snapshot.get("device") != signer:
        return WRONG_SIGNATURE
    fingerprint = f"{signer[:4]}-{signer[4:8]}".upper()
    return f"valid, signed by device {fingerprint} ({signer})"


def load(path: Path) -> tuple[dict, str | None]:
    """The file's content, and what its signature says."""
    data = path.read_bytes()
    if data.startswith(ENCRYPTED_MAGIC):
        data = decrypt_file(data)
    if data[:2] == GZIP_MAGIC:
        data = gzip.decompress(data)
    text = data.decode("utf-8-sig")
    backup = json.loads(text)
    if not isinstance(backup, dict):
        raise BackupError("Not a Cashier backup.")
    return backup, check_signature(text, backup)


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
    """A format 2 block, encrypted as in src/lib/services/s3Crypto.ts."""
    params = block["params"]
    key = derive_key(
        passphrase, base64.b64decode(params["salt"]), params["iterations"]
    )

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


def ask_passphrase(prompt: str) -> str:
    if sys.stdin.isatty():
        return getpass.getpass(prompt)
    return sys.stdin.readline().rstrip("\r\n")


def to_readable(backup: dict, with_credentials: bool) -> dict:
    result = dict(backup)
    block = result.pop("secrets", None)
    # Format 3: readable once the file is open, as { "<store>:<key>": text }.
    credentials = None
    if isinstance(result.get("credentials"), dict):
        credentials = result.pop("credentials")

    # Formats 1 and 2 hold the settings and the scheduled transactions as lists.
    for section, map_name in STORES.items():
        if isinstance(result.get(section), str):
            result[section] = read_store(result[section], map_name)

    if isinstance(result.get("settings"), list):
        result["settings"] = readable_settings(result["settings"])

    device = result.get("device")
    if isinstance(device, dict) and isinstance(device.get("settings"), list):
        result["device"] = {**device, "settings": readable_settings(device["settings"])}

    if credentials is not None:
        result["credentials"] = {
            name: parse_json_text(value)
            if with_credentials
            else "hidden; use --credentials to show"
            for name, value in credentials.items()
        }
    elif block is not None:
        result["secrets"] = (
            decrypt_credentials(block, ask_passphrase("Passphrase of the credentials: "))
            if with_credentials
            else "encrypted; use --credentials to decrypt"
        )
    elif with_credentials:
        print("This file holds no credentials.", file=sys.stderr)

    return result


def main() -> int:
    parser = argparse.ArgumentParser(description="Read a Cashier backup file as readable JSON.")
    parser.add_argument("file", type=Path, help="the backup file, in any of its forms")
    parser.add_argument("-o", "--output", type=Path, help="write to a new file instead of printing")
    parser.add_argument("--credentials", action="store_true", help="also show the credentials")
    args = parser.parse_args()

    try:
        backup, signature = load(args.file)
        version = backup.get("version")
        if isinstance(version, int) and version > NEWEST_VERSION:
            raise BackupError(f"Backup format {version} is newer than this script reads.")
        readable = to_readable(backup, args.credentials)
        # In place of the key and signature, what checking them found.
        readable["signature"] = signature or "not signed"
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

    if args.credentials and (
        isinstance(readable.get("secrets"), dict)
        or isinstance(readable.get("credentials"), dict)
    ):
        print("Warning: the output holds your credentials in plain text.", file=sys.stderr)
    if signature == WRONG_SIGNATURE:
        print("Warning: the signature is wrong. The file was changed or damaged.", file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    sys.exit(main())
