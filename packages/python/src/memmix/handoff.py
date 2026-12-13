from __future__ import annotations

import json
import re
import uuid
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path

from .config import get_memmix_home
from .providers import get_provider_adapter
from .providers.claude_code import ClaudeCodeProvider
from .providers.codex import CodexProvider
from .storage.markdown import render_session_markdown
from .types import NormalizedMessage, NormalizedSession, ProviderId, SessionBundle


@dataclass
class HandoffResult:
    source_provider: ProviderId
    target_provider: ProviderId
    source_session_id: str
    new_session_id: str
    target_file_path: str
    handoff_markdown_path: str
    prompt_text: str
    resume_command: str | None = None


def encode_claude_project_path(cwd: str) -> str:
    return re.sub(r"[^a-zA-Z0-9]", "-", cwd)


def _format_message_for_handoff(m: NormalizedMessage) -> str:
    parts: list[str] = []
    if m.content and m.content.strip():
        parts.append(m.content.strip())
    if m.tool_calls:
        tool_summary = "\n".join(
            f"- Tool `{tc.name}`{f' ({tc.status})' if tc.status else ''}" for tc in m.tool_calls
        )
        parts.append(f"[Tools used]\n{tool_summary}")
    return "\n\n".join(parts).strip()


def build_handoff_markdown(session: NormalizedSession, messages: list[NormalizedMessage], max_messages: int = 60) -> str:
    sliced = messages[-max_messages:] if len(messages) > max_messages else messages
    header_lines = [
        "# Memmix Cross-Provider Handoff",
        "",
        f"You are continuing an existing coding conversation originally started in **{session.provider}** on device `{session.device_id}`.",
        "",
        f"- **Original Title:** {session.title}",
        f"- **Original Session ID:** `{session.external_id}`",
    ]
    if session.project_path:
        header_lines.append(f"- **Original Project:** `{session.project_path}`")
    if session.git_branch:
        header_lines.append(f"- **Branch:** `{session.git_branch}`")
    header_lines.extend([f"- **Messages Included:** {len(sliced)} of {len(messages)}", "", "---", ""])
    return "\n".join(header_lines) + "\n" + render_session_markdown(session, sliced)


def perform_handoff(
    bundle: SessionBundle,
    target_provider: ProviderId,
    cwd: str | None = None,
    max_messages: int = 80,
) -> HandoffResult:
    session = bundle.session
    messages = bundle.messages
    selected = messages[-max_messages:] if len(messages) > max_messages else messages
    if cwd:
        resolved_cwd = str(Path(cwd).resolve())
    elif session.project_path and Path(session.project_path).is_dir():
        resolved_cwd = str(Path(session.project_path).resolve())
    else:
        resolved_cwd = str(Path.cwd().resolve())

    new_session_id = str(uuid.uuid4())
    handoff_dir = get_memmix_home() / "handoffs"
    handoff_dir.mkdir(parents=True, exist_ok=True)
    handoff_md_path = handoff_dir / f"{new_session_id}.md"
    handoff_md = build_handoff_markdown(session, selected, max_messages=max_messages)
    handoff_md_path.write_text(handoff_md, encoding="utf-8")

    prompt_text = (
        f'Continue our previous {session.provider} conversation ("{session.title}"). '
        f"Read the full handoff transcript at {handoff_md_path} if needed and pick up right where we left off."
    )
    now_iso = datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")

    if target_provider == "claude-code":
        claude_base = ClaudeCodeProvider().get_base_dir()
        slug = encode_claude_project_path(resolved_cwd)
        target_dir = claude_base / "projects" / slug
        target_dir.mkdir(parents=True, exist_ok=True)
        target_file = target_dir / f"{new_session_id}.jsonl"

        lines: list[str] = []
        root_uuid = str(uuid.uuid4())
        lines.append(
            json.dumps(
                {
                    "type": "system",
                    "uuid": root_uuid,
                    "parentUuid": None,
                    "sessionId": new_session_id,
                    "cwd": resolved_cwd,
                    "gitBranch": session.git_branch or "main",
                    "timestamp": session.started_at or now_iso,
                    "version": "2.1.0",
                    "isSidechain": False,
                    "userType": "external",
                    "message": {
                        "role": "system",
                        "content": f"Memmix handoff imported from {session.provider} ({session.external_id}): {session.title}",
                    },
                }
            )
        )

        parent_uuid = root_uuid
        for msg in selected:
            formatted = _format_message_for_handoff(msg)
            if not formatted:
                continue
            role = "user" if msg.role == "user" else "assistant"
            msg_uuid = str(uuid.uuid4())
            lines.append(
                json.dumps(
                    {
                        "type": role,
                        "uuid": msg_uuid,
                        "parentUuid": parent_uuid,
                        "sessionId": new_session_id,
                        "cwd": resolved_cwd,
                        "gitBranch": session.git_branch or "main",
                        "timestamp": msg.created_at or now_iso,
                        "version": "2.1.0",
                        "isSidechain": False,
                        "userType": "external",
                        "message": {"role": role, "content": formatted},
                    }
                )
            )
            parent_uuid = msg_uuid

        target_file.write_text("\n".join(lines) + "\n", encoding="utf-8")
        return HandoffResult(
            source_provider=session.provider,
            target_provider="claude-code",
            source_session_id=session.id,
            new_session_id=new_session_id,
            target_file_path=str(target_file),
            handoff_markdown_path=str(handoff_md_path),
            prompt_text=prompt_text,
            resume_command=f"claude --resume {new_session_id}",
        )

    if target_provider == "codex":
        codex_base = CodexProvider().get_base_dir()
        now = datetime.now(timezone.utc)
        stamp = now.strftime("%Y-%m-%dT%H-%M-%S")
        target_dir = codex_base / "sessions" / f"{now.year:04d}" / f"{now.month:02d}" / f"{now.day:02d}"
        target_dir.mkdir(parents=True, exist_ok=True)
        target_file = target_dir / f"rollout-{stamp}-{new_session_id}.jsonl"

        lines = [
            json.dumps(
                {
                    "timestamp": now_iso,
                    "type": "session_meta",
                    "session_id": new_session_id,
                    "cwd": resolved_cwd,
                    "model": session.model_primary or "gpt-5-codex",
                    "aiTitle": session.title,
                    "payload": {
                        "id": new_session_id,
                        "cwd": resolved_cwd,
                        "model": session.model_primary or "gpt-5-codex",
                        "git": {"branch": session.git_branch} if session.git_branch else None,
                        "source": "memmix-handoff",
                    },
                }
            )
        ]

        for msg in selected:
            formatted = _format_message_for_handoff(msg)
            if not formatted:
                continue
            role = "user" if msg.role == "user" else "assistant"
            ctype = "input_text" if role == "user" else "output_text"
            lines.append(
                json.dumps(
                    {
                        "timestamp": msg.created_at or now_iso,
                        "type": "response_item",
                        "payload": {
                            "type": "message",
                            "role": role,
                            "content": [{"type": ctype, "text": formatted}],
                        },
                    }
                )
            )

        target_file.write_text("\n".join(lines) + "\n", encoding="utf-8")
        return HandoffResult(
            source_provider=session.provider,
            target_provider="codex",
            source_session_id=session.id,
            new_session_id=new_session_id,
            target_file_path=str(target_file),
            handoff_markdown_path=str(handoff_md_path),
            prompt_text=prompt_text,
            resume_command=f"codex resume {new_session_id}",
        )

    local_handoff = Path(resolved_cwd) / ".memmix-handoff.md"
    local_handoff.write_text(handoff_md, encoding="utf-8")
    return HandoffResult(
        source_provider=session.provider,
        target_provider="antigravity",
        source_session_id=session.id,
        new_session_id=new_session_id,
        target_file_path=str(local_handoff),
        handoff_markdown_path=str(handoff_md_path),
        prompt_text=(
            f'Read .memmix-handoff.md in this workspace and continue our previous {session.provider} '
            f'conversation ("{session.title}") from where we left off.'
        ),
    )


def list_recent_local_sessions(provider_filter: ProviderId | None = None, device_id: str = "local"):
    pids: list[ProviderId] = [provider_filter] if provider_filter else ["antigravity", "claude-code", "codex"]
    items = []
    for pid in pids:
        adapter = get_provider_adapter(pid)
        for f in adapter.discover()[:20]:
            try:
                parsed = adapter.parse(f, device_id=device_id, account_label="default", redact=True)
            except Exception:
                parsed = None
            if not parsed:
                continue
            items.append(
                {
                    "provider": pid,
                    "externalId": f.external_id,
                    "title": parsed.session.title,
                    "lastMessageAt": parsed.session.last_message_at,
                    "filePath": f.file_path,
                    "projectPath": parsed.session.project_path,
                }
            )
    return sorted(items, key=lambda x: x["lastMessageAt"], reverse=True)
