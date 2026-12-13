from __future__ import annotations

import base64
import getpass
import hashlib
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


def detect_credential_backend() -> str:
    sys_name = platform.system().lower()
    if sys_name == "windows":
        return "windows-dpapi"
    if sys_name == "darwin":
        return "macos-keychain"
    if sys_name == "linux":
        return "linux-secret-service"
    return "encrypted-vault"


def _vault_path() -> Path:
    return get_memmix_home() / "secrets" / "py-vault.json"


def _xor_obfuscate(data: bytes) -> bytes:
    material = f"{socket.gethostname()}::{getpass.getuser()}::{platform.system()}::memmix-py-v1".encode("utf-8")
    key = hashlib.scrypt(material, salt=b"memmix-salt-v1", n=16384, r=8, p=1, dklen=32)
    stream = bytearray()
    counter = 0
    while len(stream) < len(data):
        block = hashlib.sha256(key + counter.to_bytes(4, "big")).digest()
        stream.extend(block)
        counter += 1
    return bytes(b ^ stream[i] for i, b in enumerate(data))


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
        res = subprocess.run(["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", ps_cmd], capture_output=True)
        if res.returncode == 0:
            return "windows-dpapi"
    elif sys_name == "darwin":
        res = subprocess.run(
            ["security", "add-generic-password", "-U", "-a", getpass.getuser(), "-s", f"{SERVICE_NAME}:{key}", "-w", value],
            capture_output=True,
        )
        if res.returncode == 0:
            return "macos-keychain"
    elif sys_name == "linux":
        res = subprocess.run(
            ["secret-tool", "store", "--label", f"Memmix {key}", "service", SERVICE_NAME, "key", key],
            input=value.encode("utf-8"),
            capture_output=True,
        )
        if res.returncode == 0:
            return "linux-secret-service"

    vault: dict[str, str] = {}
    vp = _vault_path()
    if vp.exists():
        try:
            vault = json.loads(vp.read_text(encoding="utf-8"))
        except Exception:
            vault = {}
    vault[key] = base64.b64encode(_xor_obfuscate(value.encode("utf-8"))).decode("ascii")
    vp.write_text(json.dumps(vault), encoding="utf-8")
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
            res = subprocess.run(
                ["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", ps_cmd],
                capture_output=True,
                text=True,
            )
            if res.returncode == 0 and res.stdout.strip():
                return base64.b64decode(res.stdout.strip()).decode("utf-8")
    elif sys_name == "darwin":
        res = subprocess.run(
            ["security", "find-generic-password", "-a", getpass.getuser(), "-s", f"{SERVICE_NAME}:{key}", "-w"],
            capture_output=True,
            text=True,
        )
        if res.returncode == 0 and res.stdout.strip():
            return res.stdout.strip()
    elif sys_name == "linux":
        res = subprocess.run(
            ["secret-tool", "lookup", "service", SERVICE_NAME, "key", key],
            capture_output=True,
            text=True,
        )
        if res.returncode == 0 and res.stdout.strip():
            return res.stdout.strip()

    vp = _vault_path()
    if vp.exists():
        try:
            vault = json.loads(vp.read_text(encoding="utf-8"))
            if key in vault:
                return _xor_obfuscate(base64.b64decode(vault[key])).decode("utf-8")
        except Exception:
            return None
    return None
