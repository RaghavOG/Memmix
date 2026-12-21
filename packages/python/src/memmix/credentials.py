from __future__ import annotations

import base64
import getpass
import hashlib
import hmac
import json
import os
import platform
import re
import socket
import subprocess
from pathlib import Path
from typing import Literal

from .config import ensure_memmix_dirs, get_memmix_home

SecretKey = Literal["github_token", "mongodb_uri", "postgres_uri"]
SERVICE_NAME = "memmix-cli"


def _safe_filename(key: str) -> str:
    return re.sub(r"[^a-z0-9_-]", "_", key, flags=re.IGNORECASE)


def _run_quiet(cmd: list[str], **kwargs) -> subprocess.CompletedProcess | None:
    """Run a credential helper; return None when the binary is missing or cannot be started."""
    try:
        return subprocess.run(cmd, capture_output=True, **kwargs)
    except (OSError, subprocess.SubprocessError):
        return None


def detect_credential_backend() -> str:
    sys_name = platform.system().lower()
    if sys_name == "windows":
        return "windows-dpapi"
    if sys_name == "darwin":
        return "macos-keychain"
    if sys_name == "linux":
        return "linux-secret-service"
    return "encrypted-vault"


def _secrets_dir() -> Path:
    d = get_memmix_home() / "secrets"
    d.mkdir(parents=True, exist_ok=True, mode=0o700)
    try:
        os.chmod(d, 0o700)
    except OSError:
        pass
    return d


def _vault_path() -> Path:
    return get_memmix_home() / "secrets" / "py-vault.json"


def _vault_key_path() -> Path:
    return get_memmix_home() / "secrets" / "vault.key"


class VaultError(RuntimeError):
    """The local file vault exists but cannot be read or de-obfuscated."""


def _write_private_file(path: Path, data: bytes) -> None:
    """Write ``data`` atomically to ``path`` with mode 0600 (open with the mode, then chmod to be sure)."""
    tmp = path.with_name(f".{path.name}.{os.getpid()}.tmp")
    fd = os.open(str(tmp), os.O_WRONLY | os.O_CREAT | os.O_TRUNC | getattr(os, "O_BINARY", 0), 0o600)
    try:
        os.write(fd, data)
    finally:
        os.close(fd)
    try:
        os.chmod(tmp, 0o600)
    except OSError:
        pass
    os.replace(tmp, path)
    try:
        os.chmod(path, 0o600)
    except OSError:
        pass


def _load_vault_key(create: bool = True) -> bytes | None:
    """Random 32-byte key stored at MEMMIX_HOME/secrets/vault.key (0600), created on first use."""
    kp = _vault_key_path()
    if kp.exists():
        key = kp.read_bytes()
        if len(key) != 32:
            raise VaultError(f"Memmix vault key at {kp} is corrupt (expected 32 bytes, found {len(key)}).")
        return key
    if not create:
        return None
    _secrets_dir()
    key = os.urandom(32)
    try:
        fd = os.open(str(kp), os.O_WRONLY | os.O_CREAT | os.O_EXCL | getattr(os, "O_BINARY", 0), 0o600)
    except FileExistsError:
        return _load_vault_key(create=False)
    try:
        os.write(fd, key)
    finally:
        os.close(fd)
    try:
        os.chmod(kp, 0o600)
    except OSError:
        pass
    return key


def _legacy_key() -> bytes:
    """Host-derived key used by vault version 1. Only used to read an old vault once before migrating."""
    material = f"{socket.gethostname()}::{getpass.getuser()}::{platform.system()}::memmix-py-v1".encode("utf-8")
    return hashlib.scrypt(material, salt=b"memmix-salt-v1", n=16384, r=8, p=1, dklen=32)


def _xor_obfuscate(data: bytes, key: bytes | None = None) -> bytes:
    """XOR ``data`` with a SHA-256 counter keystream.

    This is OBFUSCATION, not encryption: there is no nonce or authentication, and anyone who can
    read ``vault.key`` (same user account) can recover the values. It only keeps secrets out of
    plain sight in the file-vault fallback; OS keychains are preferred whenever available.
    """
    if key is None:
        key = _legacy_key()
    stream = bytearray()
    counter = 0
    while len(stream) < len(data):
        block = hashlib.sha256(key + counter.to_bytes(4, "big")).digest()
        stream.extend(block)
        counter += 1
    return bytes(b ^ stream[i] for i, b in enumerate(data))


def _key_check(key: bytes) -> str:
    return hmac.new(key, b"memmix-vault-check-v2", hashlib.sha256).hexdigest()


def _decode_entries(raw: dict[str, str], key: bytes, vp: Path) -> dict[str, str]:
    out: dict[str, str] = {}
    for name, val in raw.items():
        try:
            out[name] = _xor_obfuscate(base64.b64decode(val, validate=True), key).decode("utf-8")
        except Exception as exc:
            raise VaultError(
                f"Memmix file vault at {vp} could not be decrypted (entry {name!r}). "
                "Re-run `memmix-py init` after moving the file aside."
            ) from exc
    return out


def _save_vault(values: dict[str, str]) -> None:
    _secrets_dir()
    key = _load_vault_key(create=True)
    assert key is not None
    doc = {
        "version": 2,
        "check": _key_check(key),
        "entries": {k: base64.b64encode(_xor_obfuscate(v.encode("utf-8"), key)).decode("ascii") for k, v in values.items()},
    }
    _write_private_file(_vault_path(), json.dumps(doc).encode("utf-8"))


def _load_vault() -> dict[str, str]:
    """Return the de-obfuscated vault. Raises VaultError if the vault exists but cannot be read."""
    vp = _vault_path()
    if not vp.exists():
        return {}
    try:
        doc = json.loads(vp.read_text(encoding="utf-8"))
    except Exception as exc:
        raise VaultError(f"Memmix file vault at {vp} is not valid JSON and cannot be decrypted.") from exc
    if not isinstance(doc, dict):
        raise VaultError(f"Memmix file vault at {vp} has an unexpected format.")

    if doc.get("version") == 2:
        key = _load_vault_key(create=False)
        if key is None or not hmac.compare_digest(str(doc.get("check") or ""), _key_check(key)):
            raise VaultError(
                f"Memmix file vault at {vp} cannot be decrypted: the key at {_vault_key_path()} is missing or does not match."
            )
        entries = doc.get("entries")
        if not isinstance(entries, dict):
            raise VaultError(f"Memmix file vault at {vp} has an unexpected format.")
        return _decode_entries(entries, key, vp)

    # Legacy v1 vault (flat {key: b64}) with the host-derived key: read once, re-save with the random key.
    values = _decode_entries({k: v for k, v in doc.items() if isinstance(v, str)}, _legacy_key(), vp)
    _save_vault(values)
    return values


def set_secret(key: SecretKey, value: str) -> str:
    ensure_memmix_dirs()
    sys_name = platform.system().lower()

    if sys_name == "windows":
        dpapi_path = get_memmix_home() / "secrets" / f"{_safe_filename(key)}.dpapi"
        b64_plain = base64.b64encode(value.encode("utf-8")).decode("ascii")
        escaped_path = str(dpapi_path).replace("'", "''")
        ps_cmd = (
            "Add-Type -AssemblyName System.Security; "
            f"$bytes = [Convert]::FromBase64String('{b64_plain}'); "
            "$enc = [System.Security.Cryptography.ProtectedData]::Protect($bytes, $null, [System.Security.Cryptography.DataProtectionScope]::CurrentUser); "
            f"[IO.File]::WriteAllText('{escaped_path}', [Convert]::ToBase64String($enc))"
        )
        res = _run_quiet(["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", ps_cmd])
        if res is not None and res.returncode == 0:
            return "windows-dpapi"
    elif sys_name == "darwin":
        res = _run_quiet(
            ["security", "add-generic-password", "-U", "-a", getpass.getuser(), "-s", f"{SERVICE_NAME}:{key}", "-w", value]
        )
        if res is not None and res.returncode == 0:
            return "macos-keychain"
    elif sys_name == "linux":
        # The secret goes on stdin (never argv); fall back to the file vault if the binary is missing or fails.
        res = _run_quiet(
            ["secret-tool", "store", "--label", f"Memmix {key}", "service", SERVICE_NAME, "key", key],
            input=value.encode("utf-8"),
        )
        if res is not None and res.returncode == 0:
            return "linux-secret-service"

    vault = _load_vault()  # raises VaultError rather than silently overwriting an unreadable vault
    vault[key] = value
    _save_vault(vault)
    return "encrypted-vault"


def get_secret(key: SecretKey) -> str | None:
    env_map = {
        "github_token": "MEMMIX_GITHUB_TOKEN",
        "mongodb_uri": "MEMMIX_MONGODB_URI",
        "postgres_uri": "MEMMIX_POSTGRES_URI",
    }
    if os.environ.get(env_map[key]):
        return os.environ[env_map[key]]

    sys_name = platform.system().lower()
    if sys_name == "windows":
        dpapi_path = get_memmix_home() / "secrets" / f"{_safe_filename(key)}.dpapi"
        if dpapi_path.exists():
            escaped_path = str(dpapi_path).replace("'", "''")
            ps_cmd = (
                "Add-Type -AssemblyName System.Security; "
                f"$enc = [Convert]::FromBase64String((Get-Content -Raw '{escaped_path}')); "
                "$dec = [System.Security.Cryptography.ProtectedData]::Unprotect($enc, $null, [System.Security.Cryptography.DataProtectionScope]::CurrentUser); "
                "[Convert]::ToBase64String($dec)"
            )
            res = _run_quiet(["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", ps_cmd], text=True)
            if res is not None and res.returncode == 0 and res.stdout.strip():
                return base64.b64decode(res.stdout.strip()).decode("utf-8")
    elif sys_name == "darwin":
        res = _run_quiet(["security", "find-generic-password", "-a", getpass.getuser(), "-s", f"{SERVICE_NAME}:{key}", "-w"], text=True)
        if res is not None and res.returncode == 0 and res.stdout.strip():
            return res.stdout.strip()
    elif sys_name == "linux":
        res = _run_quiet(["secret-tool", "lookup", "service", SERVICE_NAME, "key", key], text=True)
        if res is not None and res.returncode == 0 and res.stdout.strip():
            return res.stdout.strip()

    return _load_vault().get(key)
