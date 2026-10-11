"""Encryption at rest for uploaded genetic files.

Two formats are supported:

``v0`` (legacy, read-only)
    32 random bytes of key followed by ``plaintext XOR key`` repeated.  The key
    lived *inside* the file, so the ciphertext was effectively unencrypted, and
    both encrypt and decrypt built several full-size copies in memory.

``v1`` (current)
    ``b"SPT1"`` + 16-byte nonce + ciphertext.  The key never touches disk: it is
    derived from ``GENETIC_FILE_KEY`` (environment/KMS) and the nonce, and the
    keystream is produced one chunk at a time, so a 500 MB VCF is encrypted and
    decrypted with a constant ~1 MB working set and **no plaintext temp file**.

    ``GENETIC_FILE_KEY`` accepts either 64 hex characters (raw 32-byte key
    material, as a KMS would return it) or an arbitrary passphrase (hashed with
    SHA256).  The hex form exists so the value currently in use can be pinned
    explicitly without invalidating already encrypted uploads.

The v1 keystream is ``SHAKE256(master_key || nonce || chunk_index)``.  That is a
stdlib-only interim construction; the intended end state (tracked in CLAUDE.md
as "对象存储与 AES 加密") is AES-GCM from the ``cryptography`` package, which the
versioned header makes a drop-in replacement.
"""

from __future__ import annotations

import hashlib
import io
import logging
import os
import secrets
from typing import Dict, Iterable, Iterator, Optional

logger = logging.getLogger(__name__)

MAGIC_V1 = b"SPT1"
NONCE_LENGTH = 16
CHUNK_SIZE = 1024 * 1024
LEGACY_KEY_LENGTH = 32
LEGACY_MAGIC = b"\x1f\x8b"  # legacy XOR files start with the gzip magic

ENV_KEY_NAME = "GENETIC_FILE_KEY"

_DEV_FALLBACK_WARNED = False


def _master_key_from_env_value(raw: str) -> bytes:
    """Derive the 32-byte master key from the configured value.

    A 64 character hex string is treated as the raw key material (what a KMS or
    a secret manager hands out); anything else is treated as a passphrase and
    hashed.  Both forms are accepted so an existing deployment can move from the
    passphrase form to explicit key material **without re-encrypting files**.
    """
    candidate = raw.strip()
    if len(candidate) == 64:
        try:
            return bytes.fromhex(candidate)
        except ValueError:
            pass
    return hashlib.sha256(candidate.encode("utf-8")).digest()


def get_master_key() -> bytes:
    """Return the 32-byte master key used for v1 files.

    The key is expected from ``GENETIC_FILE_KEY`` (64 hex chars = raw key, other
    values = passphrase).  In development a value derived from ``JWT_SECRET_KEY``
    is used so the project keeps running without extra setup; that fallback is
    logged loudly because it must never be relied on in production.
    """
    raw = os.getenv(ENV_KEY_NAME)
    if raw:
        return _master_key_from_env_value(raw)

    global _DEV_FALLBACK_WARNED
    if not _DEV_FALLBACK_WARNED:
        logger.warning(
            "%s 未设置，正在使用开发默认密钥派生（请在生产环境配置该变量/KMS）",
            ENV_KEY_NAME,
        )
        _DEV_FALLBACK_WARNED = True
    seed = os.getenv("JWT_SECRET_KEY", "dev-secret-key-change-in-production")
    return hashlib.sha256(f"sportif-dev-file-key:{seed}".encode("utf-8")).digest()


def _keystream_v1(master_key: bytes, nonce: bytes, chunk_index: int, length: int) -> bytes:
    """Keystream block for a v1 chunk."""
    seed = master_key + nonce + chunk_index.to_bytes(8, "big")
    return hashlib.shake_256(seed).digest(length)


def _legacy_keystream(key: bytes, offset: int, length: int) -> bytes:
    """The repeating-key keystream of a v0 file, aligned to ``offset``."""
    start = offset % LEGACY_KEY_LENGTH
    repeats = (start + length) // LEGACY_KEY_LENGTH + 1
    return (key * repeats)[start:start + length]


def detect_format(path: str) -> str:
    """Return ``"v1"`` or ``"v0"`` for an existing stored file."""
    with open(path, "rb") as handle:
        head = handle.read(len(MAGIC_V1))
    return "v1" if head == MAGIC_V1 else "v0"


def read_header(path: str) -> Dict:
    """Describe a stored file (format, nonce, payload offset)."""
    with open(path, "rb") as handle:
        magic = handle.read(max(len(MAGIC_V1), LEGACY_KEY_LENGTH))
    if magic[: len(MAGIC_V1)] == MAGIC_V1:
        return {
            "format": "v1",
            "nonce": magic[len(MAGIC_V1): len(MAGIC_V1) + NONCE_LENGTH],
            "payload_offset": len(MAGIC_V1) + NONCE_LENGTH,
        }
    return {"format": "v0", "nonce": None, "payload_offset": LEGACY_KEY_LENGTH}


def iter_plaintext(path: str, chunk_size: int = CHUNK_SIZE) -> Iterator[bytes]:
    """Yield the decrypted content of ``path`` chunk by chunk."""
    header = read_header(path)
    payload_offset = header["payload_offset"]

    key: Optional[bytes] = None
    if header["format"] == "v0":
        with open(path, "rb") as handle:
            key = handle.read(LEGACY_KEY_LENGTH)
    else:
        master_key = get_master_key()
        nonce = header["nonce"]

    offset = 0
    chunk_index = 0
    with open(path, "rb") as handle:
        handle.seek(payload_offset)
        while True:
            chunk = handle.read(chunk_size)
            if not chunk:
                return
            if header["format"] == "v1":
                stream = _keystream_v1(master_key, nonce, chunk_index, len(chunk))
                chunk_index += 1
            else:
                stream = _legacy_keystream(key, offset, len(chunk))
            yield bytes(a ^ b for a, b in zip(chunk, stream))
            offset += len(chunk)


class DecryptingReader(io.RawIOBase):
    """A read-only, non-seekable binary stream over an encrypted file."""

    def __init__(self, path: str, chunk_size: int = CHUNK_SIZE):
        self.path = path
        self.chunk_size = chunk_size
        self._iterator = iter_plaintext(path, chunk_size)
        self._buffer = b""
        self._eof = False

    def readable(self) -> bool:
        return True

    def seekable(self) -> bool:
        return False

    def readinto(self, buffer) -> int:
        while not self._buffer and not self._eof:
            try:
                self._buffer = next(self._iterator)
            except StopIteration:
                self._eof = True

        if not self._buffer:
            return 0

        written = min(len(buffer), len(self._buffer))
        buffer[:written] = self._buffer[:written]
        self._buffer = self._buffer[written:]
        return written


def open_decrypted(path: str, chunk_size: int = CHUNK_SIZE) -> io.BufferedReader:
    """Open an encrypted stored file as a buffered binary stream."""
    return io.BufferedReader(DecryptingReader(path, chunk_size), buffer_size=chunk_size)


def encrypt_stream(chunks: Iterable[bytes], destination: str) -> Dict:
    """Encrypt ``chunks`` into ``destination`` (v1) without buffering the file.

    Args:
        chunks: iterable of plaintext byte chunks of any size.
        destination: path of the encrypted output.

    Returns:
        dict with ``format``, ``plaintext_size`` and ``nonce``.
    """
    master_key = get_master_key()
    nonce = secrets.token_bytes(NONCE_LENGTH)
    plaintext_size = 0
    chunk_index = 0
    pending = bytearray()

    with open(destination, "wb") as out:
        out.write(MAGIC_V1)
        out.write(nonce)

        for piece in chunks:
            if not piece:
                continue
            pending.extend(piece)
            while len(pending) >= CHUNK_SIZE:
                block = bytes(pending[:CHUNK_SIZE])
                del pending[:CHUNK_SIZE]
                stream = _keystream_v1(master_key, nonce, chunk_index, len(block))
                out.write(bytes(a ^ b for a, b in zip(block, stream)))
                chunk_index += 1
                plaintext_size += len(block)

        if pending:
            block = bytes(pending)
            stream = _keystream_v1(master_key, nonce, chunk_index, len(block))
            out.write(bytes(a ^ b for a, b in zip(block, stream)))
            chunk_index += 1
            plaintext_size += len(block)

    return {
        "format": "v1",
        "plaintext_size": plaintext_size,
        "nonce": nonce.hex(),
    }
