from __future__ import annotations

from typing import Any

from ..types import ProviderDetectionResult, ProviderId
from .antigravity import AntigravityProvider
from .claude_code import ClaudeCodeProvider
from .codex import CodexProvider


def get_provider_adapter(provider: ProviderId, config: dict[str, Any] | None = None):
    custom = (config or {}).get("providers", {}).get(provider, {}).get("customPath")
    if provider == "antigravity":
        return AntigravityProvider(custom)
    if provider == "claude-code":
        return ClaudeCodeProvider(custom)
    if provider == "codex":
        return CodexProvider(custom)
    raise ValueError(f"Unknown provider: {provider}")


def detect_all_providers(config: dict[str, Any] | None = None) -> list[ProviderDetectionResult]:
    return [
        get_provider_adapter("antigravity", config).detect(),
        get_provider_adapter("claude-code", config).detect(),
        get_provider_adapter("codex", config).detect(),
    ]
