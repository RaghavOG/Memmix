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


HANDOFF_TARGETS: tuple[str, ...] = ("claude-code", "codex", "antigravity")


def _format_message_for_handoff(
    m: NormalizedMessage, include_tools: bool = False, include_thinking: bool = False
) -> str:
    parts: list[str] = []
    if include_thinking and m.thinking and m.thinking.strip():
        parts.append(f"[Thinking]\n{m.thinking.strip()}")
    if m.content and m.content.strip():
        parts.append(m.content.strip())
    if include_tools and m.tool_calls:
        tool_summary = "\n".join(
            f"- Tool `{tc.name}`{f' ({tc.status})' if tc.status else ''}" for tc in m.tool_calls
        )
        parts.append(f"[Tools used]\n{tool_summary}")
    return "\n\n".join(parts).strip()


def _is_pure_tool_wrapper(m: NormalizedMessage) -> bool:
    if m.role == "tool":
        return True
    if m.content.strip():
        return False
    return bool(m.tool_calls)


def select_handoff_messages(
    messages: list[NormalizedMessage],
    max_messages: int = 80,
    include_tools: bool = False,
    include_thinking: bool = False,
) -> dict[str, object]:
    summaries = [m for m in messages if m.role == "system" and m.content.startswith("[Compaction Summary]")]
    latest_summary = summaries[-1] if summaries else None

    filtered: list[NormalizedMessage] = []
    for m in messages:
        if not include_tools and _is_pure_tool_wrapper(m):
            continue
        if m.role == "system":
            continue
        text = m.content.strip()
        if not text and not (include_tools and m.tool_calls) and not (include_thinking and m.thinking and m.thinking.strip()):
            continue
        cleaned = NormalizedMessage(
            id=m.id,
            session_id=m.session_id,
            sequence_index=m.sequence_index,
            parent_id=m.parent_id,
            role=m.role,
            content=m.content,
            thinking=m.thinking if include_thinking else None,
            model=m.model,
            input_tokens=m.input_tokens,
            output_tokens=m.output_tokens,
            cache_read_tokens=m.cache_read_tokens,
            tool_calls=m.tool_calls if include_tools else None,
            created_at=m.created_at,
        )
        if (
            filtered
            and filtered[-1].role == cleaned.role
            and filtered[-1].content.strip() == cleaned.content.strip()
            and not cleaned.tool_calls
        ):
            continue
        filtered.append(cleaned)

    all_user_prompts = [m for m in filtered if m.role == "user" and m.content.strip()]
    max_messages = max(1, int(max_messages))

    if len(filtered) <= max_messages:
        conversation = filtered
    else:
        # Anchors: every earlier user prompt plus the last substantive assistant reply to it.
        anchors: list[list[int]] = []
        for i, msg in enumerate(filtered):
            if msg.role == "user":
                group = [i]
                last_assistant: int | None = None
                for j in range(i + 1, len(filtered)):
                    if filtered[j].role == "user":
                        break
                    if filtered[j].role == "assistant" and filtered[j].content.strip():
                        last_assistant = j
                if last_assistant is not None:
                    group.append(last_assistant)
                anchors.append(group)
        anchor_count = sum(len(g) for g in anchors)
        # Keep the most recent tail, then spend the remaining budget on anchors (newest first),
        # never exceeding max_messages in total.
        tail_len = min(len(filtered), max(1, max_messages // 2, max_messages - anchor_count))
        tail_start = len(filtered) - tail_len
        keep: set[int] = set(range(tail_start, len(filtered)))
        for group in reversed(anchors):
            for idx in group:
                if len(keep) >= max_messages:
                    break
                if idx < tail_start:
                    keep.add(idx)
            if len(keep) >= max_messages:
                break
        conversation = [filtered[i] for i in sorted(keep)]

    return {
        "latest_summary": latest_summary,
        "all_user_prompts": all_user_prompts,
        "conversation": conversation,
        "total_source": len(messages),
    }


def build_handoff_markdown(
    session: NormalizedSession,
    messages: list[NormalizedMessage],
    max_messages: int = 80,
    include_tools: bool = False,
    include_thinking: bool = False,
    total_source_messages: int | None = None,
) -> str:
    selection = select_handoff_messages(
        messages,
        max_messages=max_messages,
        include_tools=include_tools,
        include_thinking=include_thinking,
    )
    latest_summary: NormalizedMessage | None = selection["latest_summary"]  # type: ignore[assignment]
    all_user_prompts: list[NormalizedMessage] = selection["all_user_prompts"]  # type: ignore[assignment]
    conversation: list[NormalizedMessage] = selection["conversation"]  # type: ignore[assignment]
    total_count = total_source_messages if total_source_messages is not None else len(messages)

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
    header_lines.extend(
        [
            f"- **User Prompts Preserved:** {len(all_user_prompts)} of {len(all_user_prompts)}",
            f"- **Transcript Messages:** {len(conversation)} conversational turns (filtered from {total_count} raw events)",
            "",
            "---",
            "",
        ]
    )

    sections = ["\n".join(header_lines)]
    if latest_summary is not None:
        sections.append("## Latest Compaction Summary\n")
        sections.append(re.sub(r"^\[Compaction Summary\]\s*", "", latest_summary.content, flags=re.IGNORECASE).strip())
        sections.append("\n---\n")

    if all_user_prompts:
        sections.append(f"## All User Prompts ({len(all_user_prompts)})\n")
        for idx, u in enumerate(all_user_prompts, 1):
            single = re.sub(r"\s+", " ", u.content.strip())
            preview = f"{single[:500]}..." if len(single) > 500 else single
            sections.append(f"{idx}. **{u.created_at}** — {preview}")
        sections.append("\n---\n")

    body = render_session_markdown(
        session,
        conversation,
        include_tools=include_tools,
        include_thinking=include_thinking,
    )
    sections.append(body)
    return "\n".join(sections)


def perform_handoff(
    bundle: SessionBundle,
    target_provider: ProviderId,
    cwd: str | None = None,
    max_messages: int = 80,
    include_tools: bool = False,
    include_thinking: bool = False,
) -> HandoffResult:
    if target_provider not in HANDOFF_TARGETS:
        raise ValueError(f"Unknown handoff target provider: {target_provider!r} (expected one of {', '.join(HANDOFF_TARGETS)})")
    session = bundle.session
    messages = bundle.messages
    max_messages = max(1, int(max_messages))
    selection = select_handoff_messages(
        messages,
        max_messages=max_messages,
        include_tools=include_tools,
        include_thinking=include_thinking,
    )
    latest_summary: NormalizedMessage | None = selection["latest_summary"]  # type: ignore[assignment]
    conversation: list[NormalizedMessage] = selection["conversation"]  # type: ignore[assignment]
    if latest_summary is not None and len(conversation) >= max_messages:
        conversation = conversation[len(conversation) - (max_messages - 1):] if max_messages > 1 else []
    selected: list[NormalizedMessage] = ([latest_summary] if latest_summary else []) + conversation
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
    handoff_md = build_handoff_markdown(
        session,
        messages,
        max_messages=max_messages,
        include_tools=include_tools,
        include_thinking=include_thinking,
        total_source_messages=len(messages),
    )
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
            formatted = _format_message_for_handoff(msg, include_tools=include_tools, include_thinking=include_thinking)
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
            formatted = _format_message_for_handoff(msg, include_tools=include_tools, include_thinking=include_thinking)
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
