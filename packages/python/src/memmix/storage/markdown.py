from __future__ import annotations

import json

from ..types import NormalizedMessage, NormalizedSession


def render_session_markdown(
    session: NormalizedSession,
    messages: list[NormalizedMessage],
    include_tools: bool = True,
    include_thinking: bool = True,
) -> str:
    lines: list[str] = [
        f"# {session.title}",
        "",
        f"- **Provider:** `{session.provider}`",
        f"- **Device:** `{session.device_id}` ({session.account_label})",
    ]
    if session.project_path:
        lines.append(f"- **Project:** `{session.project_path}`")
    if session.git_branch:
        lines.append(f"- **Branch:** `{session.git_branch}`")
    if session.model_primary:
        lines.append(f"- **Model:** `{session.model_primary}`")
    lines.extend(
        [
            f"- **Started:** {session.started_at}",
            f"- **Last Active:** {session.last_message_at}",
            f"- **Tokens:** {session.total_input_tokens:,} in / {session.total_output_tokens:,} out",
            "",
            "---",
            "",
        ]
    )

    for msg in messages:
        lines.append(f"## {msg.role.upper()} · {msg.created_at}")
        if msg.model:
            lines.append(f"*Model: `{msg.model}`*")
        lines.append("")

        if include_thinking and msg.thinking:
            lines.extend(["<details>", "<summary>Thinking</summary>", "", "```text", msg.thinking, "```", "</details>", ""])

        if msg.content:
            lines.extend([msg.content, ""])

        if include_tools and msg.tool_calls:
            for tc in msg.tool_calls:
                status_part = f" ({tc.status})" if tc.status else ""
                lines.extend(["<details>", f"<summary>Tool: <code>{tc.name}</code>{status_part}</summary>", ""])
                if tc.input is not None:
                    inp = tc.input if isinstance(tc.input, str) else json.dumps(tc.input, indent=2)
                    lines.extend(["**Input:**", "```json", inp, "```"])
                if tc.output:
                    lines.extend(["**Output:**", "```text", tc.output, "```"])
                lines.extend(["</details>", ""])

    return "\n".join(lines)
