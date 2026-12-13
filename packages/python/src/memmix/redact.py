from __future__ import annotations

import re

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
    (
        re.compile(r"\b((?:mongodb(?:\+srv)?|postgres(?:ql)?|mysql|redis):\/\/[^:\s/@]+:)([^@\s/]+)(@[^\s'\"]+)", re.IGNORECASE),
        r"\1[REDACTED:PASSWORD]\3",
    ),
    (
        re.compile(r"(\bAuthorization\s*:\s*Bearer\s+)[A-Za-z0-9\-._~+/]+=*", re.IGNORECASE),
        r"\1[REDACTED:BEARER]",
    ),
    (
        re.compile(
            r"-----BEGIN (?:RSA |EC |OPENSSH |PGP )?PRIVATE KEY-----[\s\S]*?-----END (?:RSA |EC |OPENSSH |PGP )?PRIVATE KEY-----"
        ),
        "[REDACTED:PRIVATE_KEY]",
    ),
    (
        re.compile(
            r"^([A-Z0-9_]*(?:SECRET|TOKEN|PASSWORD|PASSWD|API_KEY|ACCESS_KEY|PRIVATE_KEY|AUTH_KEY|CLIENT_SECRET|MASTER_KEY|COOKIE_SECRET|DATABASE_URL|POSTGRES_URL|MONGODB_URI)[A-Z0-9_]*\s*=\s*)(['\"]?)([^\r\n'\"]{8,})\2$",
            re.MULTILINE,
        ),
        r"\1[REDACTED:ENV_SECRET]",
    ),
]


def redact_secrets(text: str) -> str:
    if not text:
        return text
    out = text
    for pattern, replacement in SECRET_RULES:
        out = pattern.sub(replacement, out)
    return out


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
