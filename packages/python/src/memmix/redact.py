from __future__ import annotations

import re
from typing import Any

SECRET_RULES: list[tuple[re.Pattern[str], str]] = [
    (re.compile(r"\bsk-(?:proj-|svcacct-|ant-api\d+-)?[A-Za-z0-9_-]{20,}\b"), "[REDACTED:API_KEY]"),
    (re.compile(r"\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b"), "[REDACTED:GITHUB_TOKEN]"),
    (re.compile(r"\bgithub_pat_[A-Za-z0-9_]{20,}\b"), "[REDACTED:GITHUB_PAT]"),
    (re.compile(r"\bAIza[0-9A-Za-z\-_]{30,}\b"), "[REDACTED:GOOGLE_KEY]"),
    (re.compile(r"\b(?:AKIA|ASIA)[0-9A-Z]{16}\b"), "[REDACTED:AWS_KEY]"),
    (re.compile(r"\bxox[baprs]-[0-9A-Za-z-]{10,}\b"), "[REDACTED:SLACK_TOKEN]"),
    (re.compile(r"\bhf_[A-Za-z0-9]{20,}\b"), "[REDACTED:HF_TOKEN]"),
    (re.compile(r"\bnpm_[A-Za-z0-9]{20,}\b"), "[REDACTED:NPM_TOKEN]"),
    (re.compile(r"\bpypi-[A-Za-z0-9\-_]{20,}\b"), "[REDACTED:PYPI_TOKEN]"),
    (re.compile(r"\bnpg_[A-Za-z0-9]{10,}\b"), "[REDACTED:NEON_SECRET]"),
    (re.compile(r"\bsbp_[A-Za-z0-9]{20,}\b"), "[REDACTED:SUPABASE_TOKEN]"),
    (re.compile(r"\bre_[A-Za-z0-9_]{20,}\b"), "[REDACTED:RESEND_KEY]"),
    (re.compile(r"\bxai-[A-Za-z0-9]{20,}\b"), "[REDACTED:XAI_KEY]"),
    (re.compile(r"\b(?:sk|rk|pk)_(?:live|test)_[A-Za-z0-9]{10,}\b"), "[REDACTED:STRIPE_KEY]"),
    (re.compile(r"\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}"), "[REDACTED:JWT]"),
    (
        # Connection strings, including an empty user (redis://:pw@host) and passwords containing "/".
        re.compile(
            r"\b((?:mongodb(?:\+srv)?|postgres(?:ql)?|mysql|mariadb|rediss?|amqps?):\/\/[^:\s/@]*:)(?!\[REDACTED)([^@\s]+)(@[^\s'\"]+)",
            re.IGNORECASE,
        ),
        r"\1[REDACTED:PASSWORD]\3",
    ),
    (
        re.compile(r"(\bAuthorization\s*:\s*Bearer\s+)(?!\[REDACTED)[A-Za-z0-9\-._~+/]+=*", re.IGNORECASE),
        r"\1[REDACTED:BEARER]",
    ),
    (
        re.compile(r"(\bx-api-key\s*[:=]\s*[\"']?)(?!\[REDACTED)[^\s\"',;]{8,}", re.IGNORECASE),
        r"\1[REDACTED:API_KEY]",
    ),
    (
        # Bare "Bearer <token>": needs 16+ token chars including a digit so prose like "Bearer authentication" survives.
        re.compile(r"(\bBearer\s+)(?!\[REDACTED)(?=[A-Za-z0-9\-._~+/]*\d)[A-Za-z0-9\-._~+/]{16,}=*", re.IGNORECASE),
        r"\1[REDACTED:BEARER]",
    ),
    (
        # Password in an http(s) URL: https://user:password@host
        re.compile(r"(\bhttps?://[^\s/:@'\"]{0,128}:)(?!\[REDACTED)(?![$<{])[^\s/@'\"]+(@)", re.IGNORECASE),
        r"\1[REDACTED:PASSWORD]\2",
    ),
    (
        # Command-line flags: --password X, --token=X (value must contain a digit, so placeholders survive)
        re.compile(
            r"((?<![A-Za-z0-9-])--(?:password|passwd|token|secret|api-key|client-secret|access-token|auth-token)(?:=|[ \t]+)[\"']?)"
            r"(?!\[REDACTED)(?![$<{-])(?=[^\s\"']{0,256}\d)[^\s\"']{8,}",
            re.IGNORECASE,
        ),
        r"\1[REDACTED:SECRET]",
    ),
    (
        # Quoted assignments in code, e.g. const apiKey = "..."
        re.compile(
            r"(?<![A-Za-z0-9_-])([A-Za-z0-9_-]{0,63}?(?:api[_-]?key|secret[_-]?key|access[_-]?key|private[_-]?key|secret|token|password|passwd|pwd)"
            r"[ \t]*=[ \t]*)([\"'])(?!\[REDACTED)(?!\$)(?=[^\"'\s]{0,256}\d)[^\"'\s]{8,}\2",
            re.IGNORECASE,
        ),
        r"\1\2[REDACTED:SECRET]\2",
    ),
    (
        re.compile(
            r"-----BEGIN (?:RSA |EC |DSA |OPENSSH |ENCRYPTED |PGP )?PRIVATE KEY-----[\s\S]*?"
            r"(?:-----END (?:RSA |EC |DSA |OPENSSH |ENCRYPTED |PGP )?PRIVATE KEY-----|$)"
        ),
        "[REDACTED:PRIVATE_KEY]",
    ),
    (
        # Inline assignments mid-line, e.g. "run export OPENAI_API_KEY=... then" (UPPER_CASE names only, to avoid prose).
        re.compile(
            r"(?<![A-Za-z0-9_])((?:export[ \t]+)?[A-Z][A-Z0-9_]{0,63}(?:KEY|TOKEN|SECRET|PASSWORD|PASSWD|PWD|CREDENTIALS?)[A-Z0-9_]{0,63}=)"
            r"(?!\[REDACTED)(?!\$)([\"']?)(?![0-9.]+(?:[\s\"'`;&|]|$))[^\s\"'`;&|]{8,}\2"
        ),
        r"\1\2[REDACTED:ENV_SECRET]\2",
    ),
    (
        # Shell / dotenv assignments: optional indentation and `export`, any-case names containing a secret keyword.
        re.compile(
            r"^([ \t]*(?:export[ \t]+)?[A-Za-z0-9_]{0,63}(?:KEY|TOKEN|SECRET|PASSWORD|PASSWD|PWD|CREDENTIAL)[A-Za-z0-9_]{0,63}[ \t]*=[ \t]*)"
            r"(?!\[REDACTED)(?!(?:os\.|process\.env|getenv|lambda\b|None\b|null\b|true\b|false\b|\$\{|\$\())"
            r"(?!(?:await[ \t]+)?[A-Za-z_][\w.]{0,127}\()(?![A-Za-z_]+(?:\.[A-Za-z_]+)+[;,]?(?:\s|$))"
            r"(?:([\"'])[^\r\n\"']{8,}\2|[^\s\"'#]{8,})",
            re.MULTILINE | re.IGNORECASE,
        ),
        r"\1[REDACTED:ENV_SECRET]",
    ),
    (
        # JSON / YAML forms: "api_key": "...", apiKey: ..., client_secret: '...'.
        # The look-behind pins the key to the start of an identifier, keeping this linear on long words.
        re.compile(
            r"(?<![A-Za-z0-9_-])([\"']?[A-Za-z0-9_-]{0,63}?(?:api[_-]?key|secret[_-]?key|access[_-]?key|private[_-]?key|auth[_-]?token|"
            r"access[_-]?token|refresh[_-]?token|secret|token|password|passwd|pwd|credentials?)[\"']?[ \t]*:[ \t]*)"
            r"(?!\[REDACTED)(?!(?:null|true|false|None)\b)"
            r"(?!(?:await[ \t]+)?[A-Za-z_][\w.]{0,127}\()(?![A-Za-z_]+(?:\.[A-Za-z_]+)+[;,]?(?:\s|$))"
            r"(?:(?P<dq>\")[^\"\r\n]{8,}\"|(?P<sq>')[^'\r\n]{8,}'|[^\s\"',}\]#]{8,})",
            re.IGNORECASE,
        ),
        # Keep the value's own quotes so redacted JSON/YAML stays valid.
        lambda m: f"{m.group(1)}{m.group('dq') or m.group('sq') or ''}[REDACTED:SECRET]{m.group('dq') or m.group('sq') or ''}",
    ),
]


def redact_secrets(text: str) -> str:
    if not text:
        return text
    out = text
    for pattern, replacement in SECRET_RULES:
        out = pattern.sub(replacement, out)
    return out


def redact_value(value: Any) -> Any:
    """Redact every string inside nested dicts / lists / tuples (e.g. tool-call inputs)."""
    if isinstance(value, str):
        return redact_secrets(value)
    if isinstance(value, dict):
        return {k: redact_value(v) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [redact_value(v) for v in value]
    return value


def sanitize_value(value: Any, redact: bool = True) -> Any:
    return redact_value(value) if redact else value


def truncate_output(text: str, max_bytes: int = 65_536) -> str:
    if not text:
        return text
    raw = text.encode("utf-8")
    if len(raw) <= max_bytes:
        return text
    truncated = raw[:max_bytes].decode("utf-8", errors="ignore")
    return f"{truncated}\n\n... [TRUNCATED by Memmix: {len(raw) - max_bytes} bytes omitted]"


def sanitize_text(text: str, redact: bool = True, max_bytes: int | None = None) -> str:
    out = redact_secrets(text) if redact else text
    if max_bytes and max_bytes > 0:
        out = truncate_output(out, max_bytes)
    return out
