from __future__ import annotations

import json
import os
import re
import socket
from pathlib import Path
from typing import Any


def get_memmix_home() -> Path:
    return Path(os.environ.get("MEMMIX_HOME") or (Path.home() / ".memmix"))


def get_config_path() -> Path:
    return get_memmix_home() / "config.json"


def get_state_path() -> Path:
    return get_memmix_home() / "state.json"


def get_logs_dir() -> Path:
    return get_memmix_home() / "logs"


def get_repo_cache_dir() -> Path:
    return get_memmix_home() / "repos"


def get_vault_dir() -> Path:
    return get_memmix_home() / "vault"


def get_imports_dir() -> Path:
    return get_memmix_home() / "imports"


def get_fts_db_path() -> Path:
    return get_memmix_home() / "index.db"


def ensure_memmix_dirs() -> None:
    home = get_memmix_home()
    home.mkdir(parents=True, exist_ok=True)
    get_logs_dir().mkdir(parents=True, exist_ok=True)
    secrets_dir = home / "secrets"
    secrets_dir.mkdir(parents=True, exist_ok=True, mode=0o700)
    try:
        os.chmod(secrets_dir, 0o700)
    except OSError:
        pass
    (get_vault_dir() / "blobs").mkdir(parents=True, exist_ok=True)
    get_imports_dir().mkdir(parents=True, exist_ok=True)


def create_default_config(device_id: str | None = None) -> dict[str, Any]:
    default_dev = device_id or re.sub(r"[^a-z0-9-_]", "-", socket.gethostname().lower()) or "local-device"
    return {
        "version": 1,
        "deviceId": default_dev,
        "storage": "github",
        "redactSecrets": True,
        "maxToolOutputBytes": 65_536,
        "providers": {
            "antigravity": {"enabled": True, "accountLabel": "default"},
            "claude-code": {"enabled": True, "accountLabel": "default"},
            "codex": {"enabled": True, "accountLabel": "default"},
            "cursor": {"enabled": True, "accountLabel": "default"},
            "gemini-cli": {"enabled": True, "accountLabel": "default"},
            "copilot-cli": {"enabled": True, "accountLabel": "default"},
            "chatgpt": {"enabled": True, "accountLabel": "default"},
            "claude-web": {"enabled": True, "accountLabel": "default"},
        },
        "github": {"repo": "", "branch": "main"},
        "mongodb": {"database": "memmix", "sessionsCollection": "sessions", "messagesCollection": "messages"},
        "postgres": {"schema": "public"},
    }


def load_config() -> dict[str, Any] | None:
    path = get_config_path()
    if not path.exists():
        return None
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return None


def save_config(config: dict[str, Any]) -> None:
    ensure_memmix_dirs()
    get_config_path().write_text(json.dumps(config, indent=2), encoding="utf-8")


def load_sync_state() -> dict[str, Any]:
    path = get_state_path()
    if not path.exists():
        return {"version": 1, "files": {}, "destinations": {}}
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return {"version": 1, "files": {}, "destinations": {}}


def save_sync_state(state: dict[str, Any]) -> None:
    ensure_memmix_dirs()
    get_state_path().write_text(json.dumps(state, indent=2), encoding="utf-8")
