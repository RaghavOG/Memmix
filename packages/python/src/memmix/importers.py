from __future__ import annotations

import json
import re
import socket
import zipfile
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Literal

from .config import ensure_memmix_dirs, get_imports_dir
from .providers.utils import derive_title, sha256
from .redact import sanitize_text
from .types import NormalizedMessage, NormalizedSession, SessionBundle

WebImportSource = Literal["chatgpt", "claude-web"]


def _epoch_to_iso(sec: Any, fallback: str) -> str:
    if isinstance(sec, (int, float)) and sec > 0:
        try:
            return datetime.fromtimestamp(float(sec), tz=timezone.utc).isoformat().replace("+00:00", "Z")
        except Exception:
            pass
    return fallback


def _extract_conversations_json(file_path: Path) -> str:
    if file_path.suffix.lower() == ".zip":
        with zipfile.ZipFile(file_path, "r") as zf:
            for name in zf.namelist():
                if name.lower().endswith("conversations.json"):
                    return zf.read(name).decode("utf-8")
        raise ValueError("conversations.json not found inside ZIP archive")
    return file_path.read_text(encoding="utf-8")


def _parse_chatgpt(items: list[dict[str, Any]], device_id: str, redact: bool) -> list[SessionBundle]:
    bundles: list[SessionBundle] = []
    now_iso = datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")

    for idx, conv in enumerate(items, start=1):
        ext_id = str(conv.get("id") or conv.get("conversation_id") or f"chatgpt-{idx}")
        sid = f"chatgpt:{device_id}:{ext_id}"
        mapping = conv.get("mapping") or {}

        ordered: list[dict[str, Any]] = []
        cur_node = conv.get("current_node")
        if cur_node and cur_node in mapping:
            visited: set[str] = set()
            while cur_node and cur_node in mapping and cur_node not in visited:
                visited.add(cur_node)
                ordered.append(mapping[cur_node])
                cur_node = mapping[cur_node].get("parent")
            ordered.reverse()
        else:
            ordered = sorted(mapping.values(), key=lambda n: float((n.get("message") or {}).get("create_time") or 0))

        fallback = _epoch_to_iso(conv.get("create_time"), now_iso)
        messages: list[NormalizedMessage] = []
        first_user: str | None = None
        model_primary: str | None = None

        for node in ordered:
            msg = node.get("message")
            if not isinstance(msg, dict):
                continue
            content = msg.get("content") or {}
            author_role = str((msg.get("author") or {}).get("role") or "").lower()
            if author_role == "system" and content.get("content_type") == "user_editable_context":
                continue

            role = "user" if author_role == "user" else "assistant" if author_role == "assistant" else "tool" if author_role == "tool" else "system"
            parts = content.get("parts")
            if isinstance(parts, list):
                text = "\n".join(
                    p if isinstance(p, str) else str(p.get("text") or "") if isinstance(p, dict) else ""
                    for p in parts
                ).strip()
            else:
                text = str(content.get("text") or "").strip()

            clean = sanitize_text(text, redact=redact)
            if not clean:
                continue
            if role == "user" and not first_user:
                first_user = clean
            model = (msg.get("metadata") or {}).get("model_slug")
            if model and not model_primary:
                model_primary = str(model)

            messages.append(
                NormalizedMessage(
                    id=str(msg.get("id") or f"{sid}:m:{len(messages)}"),
                    session_id=sid,
                    sequence_index=len(messages),
                    role=role,
                    content=clean,
                    model=model,
                    created_at=_epoch_to_iso(msg.get("create_time"), fallback),
                )
            )

        if not messages:
            continue
        title = sanitize_text(str(conv["title"]), redact=redact) if conv.get("title") else derive_title(first_user, f"ChatGPT {ext_id}")
        chash = sha256("|".join(f"{m.role}:{m.content}:{m.created_at}" for m in messages))
        bundles.append(
            SessionBundle(
                session=NormalizedSession(
                    id=sid,
                    external_id=ext_id,
                    provider="chatgpt",
                    device_id=device_id,
                    account_label="imported",
                    title=title,
                    project_path="import:chatgpt",
                    model_primary=model_primary or "chatgpt",
                    message_count=len(messages),
                    total_input_tokens=0,
                    total_output_tokens=0,
                    total_cache_read_tokens=0,
                    started_at=_epoch_to_iso(conv.get("create_time"), messages[0].created_at),
                    last_message_at=_epoch_to_iso(conv.get("update_time"), messages[-1].created_at),
                    source_file=f"{ext_id}.json",
                    content_hash=chash,
                ),
                messages=messages,
            )
        )
    return bundles


def _parse_claude_web(items: list[dict[str, Any]], device_id: str, redact: bool) -> list[SessionBundle]:
    bundles: list[SessionBundle] = []
    now_iso = datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")

    for idx, conv in enumerate(items, start=1):
        ext_id = str(conv.get("uuid") or f"claude-web-{idx}")
        sid = f"claude-web:{device_id}:{ext_id}"
        fallback = str(conv.get("created_at") or now_iso)
        messages: list[NormalizedMessage] = []
        first_user: str | None = None

        for cm in conv.get("chat_messages") or []:
            sender = str(cm.get("sender") or "").lower()
            role = "user" if sender in ("human", "user") else "assistant"
            parts: list[str] = []
            thinking: str | None = None

            if isinstance(cm.get("text"), str) and cm["text"].strip():
                parts.append(cm["text"].strip())
            elif isinstance(cm.get("content"), list):
                for blk in cm["content"]:
                    if not isinstance(blk, dict):
                        continue
                    if blk.get("type") == "thinking" and blk.get("thinking"):
                        thinking = sanitize_text(str(blk["thinking"]).strip(), redact=redact)
                    elif blk.get("text"):
                        parts.append(str(blk["text"]).strip())

            clean = sanitize_text("\n".join(parts).strip(), redact=redact)
            if not clean and not thinking:
                continue
            if role == "user" and not first_user and clean:
                first_user = clean

            messages.append(
                NormalizedMessage(
                    id=str(cm.get("uuid") or f"{sid}:m:{len(messages)}"),
                    session_id=sid,
                    sequence_index=len(messages),
                    role=role,
                    content=clean,
                    thinking=thinking,
                    model="claude.ai",
                    created_at=str(cm.get("created_at") or fallback),
                )
            )

        if not messages:
            continue
        title = sanitize_text(str(conv["name"]), redact=redact) if conv.get("name") else derive_title(first_user, f"Claude.ai {ext_id}")
        chash = sha256("|".join(f"{m.role}:{m.content}:{m.created_at}" for m in messages))
        bundles.append(
            SessionBundle(
                session=NormalizedSession(
                    id=sid,
                    external_id=ext_id,
                    provider="claude-web",
                    device_id=device_id,
                    account_label="imported",
                    title=title,
                    project_path="import:claude-web",
                    model_primary="claude.ai",
                    message_count=len(messages),
                    total_input_tokens=0,
                    total_output_tokens=0,
                    total_cache_read_tokens=0,
                    started_at=str(conv.get("created_at") or messages[0].created_at),
                    last_message_at=str(conv.get("updated_at") or messages[-1].created_at),
                    source_file=f"{ext_id}.json",
                    content_hash=chash,
                ),
                messages=messages,
            )
        )
    return bundles


def import_web_history(
    source: WebImportSource,
    file_path: str | Path | None = None,
    raw_json: str | None = None,
    device_id: str | None = None,
    redact: bool = True,
) -> dict[str, Any]:
    ensure_memmix_dirs()
    json_text = raw_json
    if not json_text and file_path:
        json_text = _extract_conversations_json(Path(file_path))
    if not json_text:
        raise ValueError("Either file_path or raw_json is required for web history import.")

    parsed = json.loads(json_text)
    if isinstance(parsed, list):
        items = parsed
    elif isinstance(parsed, dict) and isinstance(parsed.get("conversations"), list):
        items = parsed["conversations"]
    else:
        items = [parsed]

    dev = device_id or re.sub(r"[^a-z0-9-_]", "-", socket.gethostname().lower()) or "local-device"
    bundles = _parse_chatgpt(items, dev, redact) if source == "chatgpt" else _parse_claude_web(items, dev, redact)

    target_dir = get_imports_dir() / source
    target_dir.mkdir(parents=True, exist_ok=True)
    session_ids: list[str] = []

    for b in bundles:
        safe = re.sub(r"[^a-zA-Z0-9._-]", "_", b.session.external_id)
        out_path = target_dir / f"{safe}.json"
        b.session.source_file = str(out_path)
        payload = {"session": b.session.to_dict(), "messages": [m.to_dict() for m in b.messages]}
        out_path.write_text(json.dumps(payload, indent=2), encoding="utf-8")
        session_ids.append(b.session.id)

    return {"importedCount": len(bundles), "targetDir": str(target_dir), "sessionIds": session_ids}
