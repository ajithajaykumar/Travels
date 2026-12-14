#!/usr/bin/env python3
"""Authenticated AES-256-GCM encryption/decryption for compressed PostgreSQL backups."""

import hashlib
import os
import secrets
import sys
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.hkdf import HKDF

HEADER = b"AURELIA_GCM_V1\n"
AAD = b"aurelia-db-backup-v1"
SALT_LEN = 16
NONCE_LEN = 12


def _derive_key(passphrase: str, salt: bytes) -> bytes:
    ikm = hashlib.sha256(passphrase.encode("utf-8")).digest()
    hkdf = HKDF(algorithm=hashes.SHA256(), length=32, salt=salt, info=b"aurelia-backup-aesgcm-key")
    return hkdf.derive(ikm)


def encrypt_stream(passphrase: str, in_path: str, out_path: str) -> None:
    salt = secrets.token_bytes(SALT_LEN)
    nonce = secrets.token_bytes(NONCE_LEN)
    key = _derive_key(passphrase, salt)
    with open(in_path, "rb") as f:
        plaintext = f.read()
    ciphertext = AESGCM(key).encrypt(nonce, plaintext, AAD)
    with open(out_path, "wb") as f:
        f.write(HEADER + salt + nonce + ciphertext)


def decrypt_stream(passphrase: str, in_path: str) -> bytes:
    with open(in_path, "rb") as f:
        blob = f.read()
    prefix_len = len(HEADER) + SALT_LEN + NONCE_LEN
    if not blob.startswith(HEADER) or len(blob) <= prefix_len + 16:
        raise ValueError("Invalid encrypted backup header or truncated payload.")
    offset = len(HEADER)
    salt = blob[offset : offset + SALT_LEN]
    nonce = blob[offset + SALT_LEN : offset + SALT_LEN + NONCE_LEN]
    ciphertext = blob[prefix_len:]
    key = _derive_key(passphrase, salt)
    return AESGCM(key).decrypt(nonce, ciphertext, AAD)


def main() -> int:
    if len(sys.argv) < 3:
        sys.stderr.write("Usage: backup_crypto.py <encrypt in out | decrypt in>\n")
        return 2
    passphrase = os.environ.get("BACKUP_ENCRYPTION_KEY", "")
    if len(passphrase) < 16:
        sys.stderr.write("BACKUP_ENCRYPTION_KEY must be set (>= 16 chars).\n")
        return 2
    mode = sys.argv[1]
    if mode == "encrypt" and len(sys.argv) == 4:
        encrypt_stream(passphrase, sys.argv[2], sys.argv[3])
        return 0
    if mode == "decrypt" and len(sys.argv) == 3:
        plaintext = decrypt_stream(passphrase, sys.argv[2])
        sys.stdout.buffer.write(plaintext)
        return 0
    sys.stderr.write("Invalid arguments.\n")
    return 2


if __name__ == "__main__":
    raise SystemExit(main())
