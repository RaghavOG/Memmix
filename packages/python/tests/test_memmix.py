from memmix.redact import redact_secrets, truncate_output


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
