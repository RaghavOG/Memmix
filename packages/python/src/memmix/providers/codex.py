from __future__ import annotations

import json
import os
import re
from pathlib import Path
from typing import Any

from ..redact import sanitize_text, sanitize_value
from ..types import (
    DiscoveredSessionFile,
    NormalizedMessage,
    NormalizedSession,
    NormalizedToolCall,
    ProviderDetectionResult,
    SessionBundle,
)
from .utils import compute_content_hash, derive_title, iso_from_mtime, read_jsonl_lines


def _classify_codex_message(raw_role: str | None, text: str, redact: bool) -> tuple[str, str] | None:
    content = sanitize_text(text, redact=redact)
    trimmed = content.strip()
    if not trimmed:
        return None
    lowered = (raw_role or "assistant").lower()
    if lowered in ("developer", "system"):
        return ("system", content)
    if trimmed.startswith("This session is being continued from a previous conversation that ran out of context"):
        return ("system", f"[Compaction Summary]\n\n{content}")
    if lowered == "user" and (
        trimmed.startswith("<environment_context>")
        or trimmed.startswith("<task-notification>")
        or trimmed.startswith("<command-name>")
        or trimmed.startswith("<local-command-")
        or trimmed.startswith("# AGENTS.md instructions")
        or trimmed.startswith("<INSTRUCTIONS>")
    ):
        return ("system", content)
    if trimmed.startswith("[external_agent_tool_call:") or trimmed.startswith("[external_agent_tool_result]"):
        return ("tool", content)
    return ("user" if lowered == "user" else "assistant", content)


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

            if ltype in ("token_count", "token_usage_record") or (ltype == "event_msg" and payload.get("type") == "token_count"):
                if isinstance(payload.get("model"), str) and not primary_model:
                    primary_model = payload["model"]
                info = payload.get("info") if isinstance(payload.get("info"), dict) else {}
                usage = (
                    info.get("total_token_usage")
                    if isinstance(info.get("total_token_usage"), dict)
                    else payload.get("thread_token_usage")
                    if isinstance(payload.get("thread_token_usage"), dict)
                    else {}
                )
                if usage:
                    total_in = max(total_in, int(usage.get("input_tokens") or 0))
                    total_out = max(total_out, int(usage.get("output_tokens") or 0))
                    total_cache = max(total_cache, int(usage.get("cached_input_tokens") or 0))
                continue

            if ltype == "response_item":
                ptype = payload.get("type")
                if ptype == "message":
                    classified = _classify_codex_message(payload.get("role"), _extract_codex_text(payload.get("content")), redact)
                    if not classified:
                        continue
                    role, content = classified
                    if not project_path:
                        m = re.search(r"<cwd>([^<]+)</cwd>", content, flags=re.IGNORECASE)
                        if m:
                            project_path = m.group(1).strip()
                    prev_same = next((m for m in reversed(messages) if m.role == role), None)
                    if prev_same and prev_same.content.strip() == content.strip():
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
                                    input=sanitize_value(payload.get("arguments"), redact),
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
                raw_role = "user" if payload.get("type") == "user_message" else "assistant"
                classified = _classify_codex_message(raw_role, str(payload.get("message") or ""), redact)
                if not classified:
                    continue
                role, content = classified
                if any(m.role == role and m.content.strip() == content.strip() for m in messages):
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
                classified = _classify_codex_message(ltype, _extract_codex_text(raw_text), redact)
                if not classified:
                    continue
                role, content = classified
                if role == "user" and not first_user_prompt:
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
        title = sanitize_text(derive_title(first_user_prompt, f"Codex {file.external_id[:12]}"), redact=redact)
        content_hash = compute_content_hash(messages, redact, {"title": title})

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
