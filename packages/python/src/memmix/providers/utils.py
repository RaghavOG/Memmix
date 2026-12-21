from __future__ import annotations

import hashlib
import json
import re
from datetime import datetime, timezone
from pathlib import Path
from typing import Any


def read_jsonl_lines(file_path: str | Path) -> list[dict[str, Any]]:
    items: list[dict[str, Any]] = []
    with open(file_path, "r", encoding="utf-8", errors="replace") as f:
        for line in f:
            trimmed = line.strip()
            if not trimmed:
                continue
            try:
                parsed = json.loads(trimmed)
                if isinstance(parsed, dict):
                    items.append(parsed)
            except json.JSONDecodeError:
                continue
    return items


def sha256(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def iso_from_mtime(mtime_ms: float) -> str:
    return datetime.fromtimestamp(mtime_ms / 1000.0, tz=timezone.utc).isoformat().replace("+00:00", "Z")


def derive_title(first_user_msg: str | None, fallback: str) -> str:
    if not first_user_msg:
        return fallback
    clean = re.sub(r"<[^>]+>", " ", first_user_msg)
    clean = re.sub(r"\s+", " ", clean).strip()
    if not clean:
        return fallback
    return f"{clean[:81]}..." if len(clean) > 84 else clean


def decode_claude_project_dir(dir_name: str) -> str:
    return dir_name.replace("-", "/") if dir_name.startswith("-") else dir_name


def compute_content_hash(messages: list[Any], redact: bool, extra: Any = None) -> str:
    """Hash the full normalized content of a session (not just count + last timestamp).

    Covers role, text, thinking, tool inputs/outputs and timestamps of every message plus the
    redactSecrets flag, so edits in place and redaction toggles are detected as changes.
    """
    payload = {
        "redactSecrets": bool(redact),
        "extra": extra,
        "messages": [
            {
                "role": m.role,
                "content": m.content,
                "thinking": m.thinking,
                "createdAt": m.created_at,
                "toolCalls": [
                    {"id": tc.id, "name": tc.name, "status": tc.status, "input": tc.input, "output": tc.output}
                    for tc in (m.tool_calls or [])
                ],
            }
            for m in messages
        ],
    }
    return sha256(json.dumps(payload, sort_keys=True, ensure_ascii=False, default=str))
