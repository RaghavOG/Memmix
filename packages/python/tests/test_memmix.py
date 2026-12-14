import os
import tempfile
from pathlib import Path

from memmix.handoff import perform_handoff
from memmix.providers.claude_code import ClaudeCodeProvider
from memmix.providers.codex import CodexProvider
from memmix.redact import redact_secrets, truncate_output
from memmix.types import NormalizedMessage, NormalizedSession, SessionBundle


def test_redact_secrets():
    raw = "\n".join(
        [
            "OPENAI_API_KEY=sk-proj-abc1234567890123456789012345",
            "ghp_1234567890abcdef1234567890abcdef1234",
            "postgres://admin:supersecretpass@db.example.com:5432/memmix",
            "mongodb+srv://user:myPass999@cluster0.mongodb.net/memmix",
        ]
    )
    out = redact_secrets(raw)
    assert "sk-proj-abc1234567890123456789012345" not in out
    assert "ghp_1234567890abcdef1234567890abcdef1234" not in out
    assert "supersecretpass" not in out
    assert "myPass999" not in out
    assert "[REDACTED:PASSWORD]" in out


def test_truncate_output():
    out = truncate_output("a" * 1000, max_bytes=100)
    assert "[TRUNCATED by Memmix: 900 bytes omitted]" in out


def test_cross_provider_handoff(monkeypatch):
    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp)
        monkeypatch.setenv("MEMMIX_HOME", str(root / ".memmix"))
        monkeypatch.setenv("CLAUDE_CONFIG_DIR", str(root / ".claude"))
        monkeypatch.setenv("CODEX_HOME", str(root / ".codex"))

        bundle = SessionBundle(
            session=NormalizedSession(
                id="antigravity:laptop:agy-123",
                external_id="agy-123",
                provider="antigravity",
                device_id="laptop",
                account_label="personal",
                title="Debug Redis distributed lock timeout",
                project_path=str(root),
                git_branch="fix/redis-lock",
                model_primary="gemini-4",
                message_count=2,
                total_input_tokens=200,
                total_output_tokens=120,
                total_cache_read_tokens=0,
                started_at="2026-12-13T10:00:00Z",
                last_message_at="2026-12-13T10:01:00Z",
                source_file="/tmp/transcript.jsonl",
                content_hash="abc",
            ),
            messages=[
                NormalizedMessage(
                    id="m1",
                    session_id="antigravity:laptop:agy-123",
                    sequence_index=0,
                    role="user",
                    content="Why is our Redis lock expiring too fast?",
                    created_at="2026-12-13T10:00:00Z",
                ),
                NormalizedMessage(
                    id="m2",
                    session_id="antigravity:laptop:agy-123",
                    sequence_index=1,
                    role="assistant",
                    content="Your TTL is 500ms while GC pauses take 900ms.",
                    created_at="2026-12-13T10:01:00Z",
                ),
            ],
        )

        cc = perform_handoff(bundle, "claude-code", cwd=str(root))
        assert Path(cc.target_file_path).exists()
        assert cc.resume_command and cc.resume_command.startswith("claude --resume ")
        cc_files = ClaudeCodeProvider().discover()
        assert len(cc_files) == 1
        cc_parsed = ClaudeCodeProvider().parse(cc_files[0], device_id="laptop", account_label="default", redact=True)
        assert cc_parsed is not None and len(cc_parsed.messages) >= 2

        cx = perform_handoff(bundle, "codex", cwd=str(root))
        assert Path(cx.target_file_path).exists()
        assert cx.resume_command and cx.resume_command.startswith("codex resume ")
        cx_files = CodexProvider().discover()
        assert len(cx_files) == 1
        cx_parsed = CodexProvider().parse(cx_files[0], device_id="laptop", account_label="default", redact=True)
        assert cx_parsed is not None and len(cx_parsed.messages) == 2


def test_claude_parser_and_clean_handoff(monkeypatch):
    import json

    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp)
        monkeypatch.setenv("MEMMIX_HOME", str(root / ".memmix"))
        monkeypatch.setenv("CLAUDE_CONFIG_DIR", str(root / ".claude"))

        proj = root / ".claude" / "projects" / "proj-1"
        proj.mkdir(parents=True)
        (proj / "sess-1.jsonl").write_text(
            "\n".join(
                [
                    json.dumps({"type": "custom-title", "customTitle": "Build Agent Harness"}),
                    json.dumps(
                        {
                            "type": "user",
                            "uuid": "u1",
                            "message": {"role": "user", "content": "First requirement: build the 9 core pillars."},
                        }
                    ),
                    json.dumps(
                        {
                            "type": "assistant",
                            "uuid": "a1",
                            "message": {
                                "role": "assistant",
                                "content": [
                                    {"type": "thinking", "thinking": "Secret internal thought"},
                                    {"type": "text", "text": "I implemented the 9 core pillars."},
                                    {"type": "tool_use", "id": "t1", "name": "Bash", "input": {"command": "ls"}},
                                ],
                            },
                        }
                    ),
                    json.dumps(
                        {
                            "type": "user",
                            "uuid": "u2",
                            "message": {
                                "role": "user",
                                "content": [
                                    {
                                        "type": "tool_result",
                                        "tool_use_id": "t1",
                                        "content": [
                                            {
                                                "type": "image",
                                                "source": {"type": "base64", "media_type": "image/jpeg", "data": "HUGE_B64"},
                                            }
                                        ],
                                    }
                                ],
                            },
                        }
                    ),
                    json.dumps(
                        {
                            "type": "user",
                            "uuid": "u3",
                            "isCompactSummary": True,
                            "message": {"role": "user", "content": "Summary of earlier work on Agent Harness."},
                        }
                    ),
                ]
            ),
            encoding="utf-8",
        )

        provider = ClaudeCodeProvider()
        files = provider.discover()
        parsed = provider.parse(files[0], device_id="dev", account_label="acc", redact=True)
        assert parsed is not None
        assert parsed.session.title == "Build Agent Harness"

        res = perform_handoff(parsed, "antigravity", cwd=str(root))
        md = Path(res.target_file_path).read_text(encoding="utf-8")
        assert "First requirement: build the 9 core pillars." in md
        assert "I implemented the 9 core pillars." in md
        assert "Summary of earlier work on Agent Harness." in md
        assert "Secret internal thought" not in md
        assert "HUGE_B64" not in md
        assert "Tool: <code>tool_result</code>" not in md
