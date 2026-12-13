from __future__ import annotations

import json
import os
from pathlib import Path
from typing import Any

from ..redact import sanitize_text
from ..types import (
    DiscoveredSessionFile,
    NormalizedMessage,
    NormalizedSession,
    NormalizedToolCall,
    ProviderDetectionResult,
    SessionBundle,
)
from .utils import derive_title, iso_from_mtime, read_jsonl_lines, sha256


def _extract_codex_text(content: Any) -> str:
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        return "\n\n".join(str(c.get("text") or "") for c in content if isinstance(c, dict) and c.get("text"))
    return ""


class CodexProvider:
    id = "codex"
    display_name = "OpenAI Codex"

    def __init__(self, custom_path: str | None = None) -> None:
        self.custom_path = custom_path

    def get_base_dir(self) -> Path:
        return Path(
            self.custom_path
            or os.environ.get("CODEX_HOME")
            or os.environ.get("MEMMIX_CODEX_DIR")
            or (Path.home() / ".codex")
        )

    def detect(self) -> ProviderDetectionResult:
        base_dir = self.get_base_dir()
        if not (base_dir / "sessions").exists():
            return ProviderDetectionResult(
                provider="codex", display_name=self.display_name, detected=False, base_dir=str(base_dir), session_count=0
            )
        files = self.discover()
        return ProviderDetectionResult(
            provider="codex",
            display_name=self.display_name,
            detected=True,
            base_dir=str(base_dir),
            session_count=len(files),
        )

    def discover(self) -> list[DiscoveredSessionFile]:
        sessions_dir = self.get_base_dir() / "sessions"
        if not sessions_dir.exists():
            return []
        discovered: list[DiscoveredSessionFile] = []
        for f in sessions_dir.rglob("*.jsonl"):
            if not f.is_file():
                continue
            stat = f.stat()
            if stat.st_size == 0:
                continue
            discovered.append(
                DiscoveredSessionFile(
                    provider="codex",
                    external_id=f.stem,
                    file_path=str(f),
                    mtime_ms=stat.st_mtime * 1000.0,
                    size=stat.st_size,
                )
            )
        return sorted(discovered, key=lambda d: d.mtime_ms, reverse=True)

    def parse(self, file: DiscoveredSessionFile, device_id: str, account_label: str, redact: bool) -> SessionBundle | None:
        lines = read_jsonl_lines(file.file_path)
        if not lines:
            return None

        session_id = f"codex:{device_id}:{file.external_id}"
        messages: list[NormalizedMessage] = []
        project_path: str | None = None
        git_branch: str | None = None
        primary_model: str | None = None
        first_user_prompt: str | None = None
        total_in = total_out = total_cache = 0

        for line in lines:
            ts = str(line.get("timestamp") or iso_from_mtime(file.mtime_ms))
            payload = line.get("payload") if isinstance(line.get("payload"), dict) else {}
            ltype = line.get("type")

            if ltype in ("session_meta", "turn_context"):
                if isinstance(payload.get("cwd"), str):
                    project_path = payload["cwd"]
                if isinstance(payload.get("git"), dict) and payload["git"].get("branch"):
                    git_branch = str(payload["git"]["branch"])
                if isinstance(payload.get("model"), str):
                    primary_model = payload["model"]
                continue

            if ltype == "token_count" or (ltype == "event_msg" and payload.get("type") == "token_count"):
                info = payload.get("info") if isinstance(payload.get("info"), dict) else {}
                usage = info.get("total_token_usage") if isinstance(info.get("total_token_usage"), dict) else {}
                if usage:
                    total_in = max(total_in, int(usage.get("input_tokens") or 0))
                    total_out = max(total_out, int(usage.get("output_tokens") or 0))
                    total_cache = max(total_cache, int(usage.get("cached_input_tokens") or 0))
                continue

            if ltype == "response_item":
                ptype = payload.get("type")
                if ptype == "message":
                    role = "user" if payload.get("role") == "user" else "system" if payload.get("role") == "system" else "assistant"
                    content = sanitize_text(_extract_codex_text(payload.get("content")), redact=redact)
                    if not content:
                        continue
                    if role == "user" and not first_user_prompt:
                        first_user_prompt = content
                    messages.append(
                        NormalizedMessage(
                            id=f"{session_id}#{len(messages)}",
                            session_id=session_id,
                            sequence_index=len(messages),
                            role=role,  # type: ignore[arg-type]
                            content=content,
                            model=primary_model,
                            created_at=ts,
                        )
                    )
                elif ptype == "function_call":
                    messages.append(
                        NormalizedMessage(
                            id=f"{session_id}#{len(messages)}",
                            session_id=session_id,
                            sequence_index=len(messages),
                            role="assistant",
                            content="",
                            tool_calls=[
                                NormalizedToolCall(
                                    id=payload.get("call_id"),
                                    name=str(payload.get("name") or "function_call"),
                                    input=payload.get("arguments"),
                                )
                            ],
                            created_at=ts,
                        )
                    )
                elif ptype == "function_call_output":
                    messages.append(
                        NormalizedMessage(
                            id=f"{session_id}#{len(messages)}",
                            session_id=session_id,
                            sequence_index=len(messages),
                            role="tool",
                            content="",
                            tool_calls=[
                                NormalizedToolCall(
                                    id=payload.get("call_id"),
                                    name="function_call_output",
                                    output=sanitize_text(str(payload.get("output") or ""), redact=redact, max_bytes=65_536),
                                )
                            ],
                            created_at=ts,
                        )
                    )
                continue

            if ltype == "event_msg" and payload.get("type") in ("user_message", "agent_message"):
                role = "user" if payload.get("type") == "user_message" else "assistant"
                content = sanitize_text(str(payload.get("message") or ""), redact=redact)
                if not content:
                    continue
                if role == "user" and not first_user_prompt:
                    first_user_prompt = content
                messages.append(
                    NormalizedMessage(
                        id=f"{session_id}#{len(messages)}",
                        session_id=session_id,
                        sequence_index=len(messages),
                        role=role,  # type: ignore[arg-type]
                        content=content,
                        model=primary_model,
                        created_at=ts,
                    )
                )
                continue

            if ltype in ("user", "assistant"):
                msg_obj = line.get("message") if isinstance(line.get("message"), dict) else {}
                raw_text = msg_obj.get("content") or payload.get("content") or payload.get("message")
                content = sanitize_text(_extract_codex_text(raw_text), redact=redact)
                if not content:
                    continue
                if ltype == "user" and not first_user_prompt:
                    first_user_prompt = content
                messages.append(
                    NormalizedMessage(
                        id=f"{session_id}#{len(messages)}",
                        session_id=session_id,
                        sequence_index=len(messages),
                        role=ltype,  # type: ignore[arg-type]
                        content=content,
                        model=primary_model,
                        created_at=ts,
                    )
                )

        if not messages:
            return None

        started_at = messages[0].created_at
        last_msg_at = messages[-1].created_at
        title = derive_title(first_user_prompt, f"Codex {file.external_id[:12]}")
        content_hash = sha256(json.dumps({"messagesCount": len(messages), "lastMessageAt": last_msg_at}))

        session = NormalizedSession(
            id=session_id,
            external_id=file.external_id,
            provider="codex",
            device_id=device_id,
            account_label=account_label,
            title=title,
            project_path=project_path,
            git_branch=git_branch,
            model_primary=primary_model,
            message_count=len(messages),
            total_input_tokens=total_in,
            total_output_tokens=total_out,
            total_cache_read_tokens=total_cache,
            started_at=started_at,
            last_message_at=last_msg_at,
            source_file=file.file_path,
            content_hash=content_hash,
        )
        return SessionBundle(session=session, messages=messages)
