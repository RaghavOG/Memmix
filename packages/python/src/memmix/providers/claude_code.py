from __future__ import annotations

import json
import os
from pathlib import Path

from ..redact import sanitize_text, sanitize_value
from ..types import (
    DiscoveredSessionFile,
    NormalizedMessage,
    NormalizedSession,
    NormalizedToolCall,
    ProviderDetectionResult,
    SessionBundle,
)
from .utils import compute_content_hash, decode_claude_project_dir, derive_title, iso_from_mtime, read_jsonl_lines


_IGNORED_RECORD_TYPES = {
    "summary",
    "file-history-snapshot",
    "file-history-delta",
    "api-request",
    "api-request-route",
    "api-request-shape",
    "api-request-blob",
    "relocated",
    "attachment",
    "data-flow-records",
    "last-prompt",
    "agent-name",
    "tools-used",
    "bridge-session",
    "pr-link",
    "queue-operation",
    "derived-from",
    "atis-latch",
    "cost-state",
    "mode",
    "denial-counts",
}


def _is_system_wrapper_prompt(text: str) -> bool:
    t = text.strip()
    return t.startswith("<task-notification>") or t.startswith("<command-name>") or t.startswith("<local-command-")


def _serialize_tool_result_content(raw: object) -> str:
    if isinstance(raw, str):
        return raw
    if not isinstance(raw, list):
        return ""
    cleaned = []
    for item in raw:
        if isinstance(item, dict) and item.get("type") == "image":
            src = item.get("source") if isinstance(item.get("source"), dict) else {}
            media = src.get("media_type") or "image"
            cleaned.append({"type": "image", "omitted": f"[base64 {media} omitted]"})
        else:
            cleaned.append(item)
    return json.dumps(cleaned, indent=2)


class ClaudeCodeProvider:
    id = "claude-code"
    display_name = "Claude Code"

    def __init__(self, custom_path: str | None = None) -> None:
        self.custom_path = custom_path

    def get_base_dir(self) -> Path:
        return Path(
            self.custom_path
            or os.environ.get("CLAUDE_CONFIG_DIR")
            or os.environ.get("MEMMIX_CLAUDE_DIR")
            or (Path.home() / ".claude")
        )

    def detect(self) -> ProviderDetectionResult:
        base_dir = self.get_base_dir()
        if not (base_dir / "projects").exists():
            return ProviderDetectionResult(
                provider="claude-code", display_name=self.display_name, detected=False, base_dir=str(base_dir), session_count=0
            )
        files = self.discover()
        return ProviderDetectionResult(
            provider="claude-code",
            display_name=self.display_name,
            detected=True,
            base_dir=str(base_dir),
            session_count=len(files),
        )

    def discover(self) -> list[DiscoveredSessionFile]:
        projects_dir = self.get_base_dir() / "projects"
        if not projects_dir.exists():
            return []
        discovered: list[DiscoveredSessionFile] = []
        for folder in projects_dir.iterdir():
            if not folder.is_dir():
                continue
            for f in folder.iterdir():
                if not f.is_file() or not f.name.endswith(".jsonl"):
                    continue
                stat = f.stat()
                if stat.st_size == 0:
                    continue
                discovered.append(
                    DiscoveredSessionFile(
                        provider="claude-code",
                        external_id=f.stem,
                        file_path=str(f),
                        mtime_ms=stat.st_mtime * 1000.0,
                        size=stat.st_size,
                        project_path=decode_claude_project_dir(folder.name),
                    )
                )
        return sorted(discovered, key=lambda d: d.mtime_ms, reverse=True)

    def parse(self, file: DiscoveredSessionFile, device_id: str, account_label: str, redact: bool) -> SessionBundle | None:
        lines = read_jsonl_lines(file.file_path)
        if not lines:
            return None

        session_id = f"claude-code:{device_id}:{file.external_id}"
        messages: list[NormalizedMessage] = []
        project_path = file.project_path
        git_branch: str | None = None
        primary_model: str | None = None
        custom_title: str | None = None
        first_user_prompt: str | None = None
        total_in = total_out = total_cache = 0
        seen_usage_keys: set[str] = set()

        for i, line in enumerate(lines):
            if line.get("cwd"):
                project_path = str(line["cwd"])
            if line.get("gitBranch"):
                git_branch = str(line["gitBranch"])
            rec_type = line.get("type")
            if rec_type == "custom-title" and isinstance(line.get("customTitle"), str) and line["customTitle"].strip():
                custom_title = line["customTitle"].strip()
                continue
            if rec_type in _IGNORED_RECORD_TYPES:
                continue

            if rec_type == "system" and line.get("subtype") == "compact_boundary":
                meta = line.get("compactMetadata") if isinstance(line.get("compactMetadata"), dict) else {}
                details = (
                    f"{meta.get('trigger') or 'auto'}: {meta.get('preTokens', '?')} → {meta.get('postTokens', '?')} tokens"
                    if meta
                    else "context compacted"
                )
                messages.append(
                    NormalizedMessage(
                        id=str(line.get("uuid") or f"{session_id}#{i}"),
                        session_id=session_id,
                        sequence_index=len(messages),
                        parent_id=line.get("parentUuid"),
                        role="system",
                        content=f"[Compaction Boundary · {details}]",
                        created_at=str(line.get("timestamp") or iso_from_mtime(file.mtime_ms)),
                    )
                )
                continue

            msg = line.get("message") if isinstance(line.get("message"), dict) else {}
            if rec_type == "system" and not msg.get("content"):
                continue
            if rec_type and rec_type not in ("user", "assistant", "system"):
                continue

            is_compact_summary = bool(line.get("isCompactSummary"))
            raw_role = "system" if is_compact_summary else str(msg.get("role") or rec_type or "assistant").lower()
            role = "user" if raw_role == "user" else "system" if raw_role == "system" else "assistant"

            text_parts: list[str] = []
            thinking_parts: list[str] = []
            tool_calls: list[NormalizedToolCall] = []

            raw_content = msg.get("content")
            if isinstance(raw_content, str):
                text_parts.append(raw_content)
            elif isinstance(raw_content, list):
                for block in raw_content:
                    if not isinstance(block, dict):
                        continue
                    btype = block.get("type")
                    if btype == "text" and block.get("text"):
                        text_parts.append(str(block["text"]))
                    elif btype == "image":
                        src = block.get("source") if isinstance(block.get("source"), dict) else {}
                        media = src.get("media_type") or "image"
                        text_parts.append(f"[image attached: {media}]")
                    elif btype == "thinking" and block.get("thinking"):
                        thinking_parts.append(str(block["thinking"]))
                    elif btype == "tool_use":
                        tool_calls.append(
                            NormalizedToolCall(
                                id=block.get("id"),
                                name=str(block.get("name") or "tool_use"),
                                input=sanitize_value(block.get("input"), redact),
                            )
                        )
                    elif btype == "tool_result":
                        out_text = _serialize_tool_result_content(block.get("content"))
                        tool_calls.append(
                            NormalizedToolCall(
                                id=block.get("tool_use_id"),
                                name="tool_result",
                                output=sanitize_text(out_text, redact=redact, max_bytes=65_536),
                            )
                        )

            content = sanitize_text("\n\n".join(text_parts), redact=redact)
            if is_compact_summary and content.strip():
                content = f"[Compaction Summary]\n\n{content}"
            thinking = sanitize_text("\n\n".join(thinking_parts), redact=redact) if thinking_parts else None
            if not content and not thinking and not tool_calls:
                continue

            if role == "user" and not content.strip() and not thinking and tool_calls:
                role = "tool"
            elif role == "user" and (line.get("isMeta") or _is_system_wrapper_prompt(content)):
                role = "system"

            if role == "user" and not is_compact_summary and not first_user_prompt and content.strip():
                first_user_prompt = content
            if msg.get("model") and not primary_model:
                primary_model = str(msg["model"])

            usage = msg.get("usage") if isinstance(msg.get("usage"), dict) else {}
            # Claude Code repeats the same message.usage on every content-block line of one API
            # message: count it once per message.id (then requestId, then the line itself).
            usage_key = str(msg.get("id") or line.get("requestId") or f"line:{i}")
            if usage_key in seen_usage_keys:
                usage = {}
            elif usage:
                seen_usage_keys.add(usage_key)
            in_tok = int(usage.get("input_tokens") or 0)
            out_tok = int(usage.get("output_tokens") or 0)
            cache_tok = int(usage.get("cache_read_input_tokens") or 0)
            total_in += in_tok
            total_out += out_tok
            total_cache += cache_tok

            messages.append(
                NormalizedMessage(
                    id=str(line.get("uuid") or f"{session_id}#{i}"),
                    session_id=session_id,
                    sequence_index=len(messages),
                    parent_id=line.get("parentUuid"),
                    role=role,  # type: ignore[arg-type]
                    content=content,
                    thinking=thinking,
                    model=msg.get("model"),
                    input_tokens=in_tok or None,
                    output_tokens=out_tok or None,
                    cache_read_tokens=cache_tok or None,
                    tool_calls=tool_calls or None,
                    created_at=str(line.get("timestamp") or iso_from_mtime(file.mtime_ms)),
                )
            )

        if not messages:
            return None

        started_at = messages[0].created_at
        last_msg_at = messages[-1].created_at
        title = sanitize_text(custom_title, redact=redact) if custom_title else derive_title(first_user_prompt, f"Claude Code {file.external_id[:8]}")
        content_hash = compute_content_hash(messages, redact, {"title": title})

        session = NormalizedSession(
            id=session_id,
            external_id=file.external_id,
            provider="claude-code",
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
