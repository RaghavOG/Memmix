from __future__ import annotations

from typing import Any

from ..types import ProviderDetectionResult, ProviderId
from .antigravity import AntigravityProvider
from .claude_code import ClaudeCodeProvider
from .codex import CodexProvider
from .extra import CopilotCliProvider, CursorProvider, GeminiCliProvider, ImportedHistoryProvider

ALL_PROVIDER_IDS: list[ProviderId] = [
    "antigravity",
    "claude-code",
    "codex",
    "cursor",
    "gemini-cli",
    "copilot-cli",
    "chatgpt",
    "claude-web",
]


def get_provider_adapter(provider: ProviderId, config: dict[str, Any] | None = None):
    custom = (config or {}).get("providers", {}).get(provider, {}).get("customPath")
    if provider == "antigravity":
        return AntigravityProvider(custom)
    if provider == "claude-code":
        return ClaudeCodeProvider(custom)
    if provider == "codex":
        return CodexProvider(custom)
    if provider == "cursor":
        return CursorProvider(custom)
    if provider == "gemini-cli":
        return GeminiCliProvider(custom)
    if provider == "copilot-cli":
        return CopilotCliProvider(custom)
    if provider == "chatgpt":
        return ImportedHistoryProvider("chatgpt", custom)
    if provider == "claude-web":
        return ImportedHistoryProvider("claude-web", custom)
    raise ValueError(f"Unknown provider: {provider}")


def detect_all_providers(config: dict[str, Any] | None = None) -> list[ProviderDetectionResult]:
    return [get_provider_adapter(pid, config).detect() for pid in ALL_PROVIDER_IDS]
