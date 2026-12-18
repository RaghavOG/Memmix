from __future__ import annotations

from dataclasses import asdict, dataclass, field
from typing import Any, Literal, Protocol

ProviderId = Literal[
    "antigravity",
    "claude-code",
    "codex",
    "cursor",
    "gemini-cli",
    "copilot-cli",
    "chatgpt",
    "claude-web",
]
MessageRole = Literal["user", "assistant", "system", "tool"]


@dataclass
class NormalizedToolCall:
    name: str
    id: str | None = None
    status: str | None = None
    input: Any = None
    output: str | None = None

    def to_dict(self) -> dict[str, Any]:
        out: dict[str, Any] = {"name": self.name}
        if self.id is not None:
            out["id"] = self.id
        if self.status is not None:
            out["status"] = self.status
        if self.input is not None:
            out["input"] = self.input
        if self.output is not None:
            out["output"] = self.output
        return out


@dataclass
class NormalizedArtifact:
    filename: str
    content: str
    updated_at: str | None = None

    def to_dict(self) -> dict[str, Any]:
        d: dict[str, Any] = {"filename": self.filename, "content": self.content}
        if self.updated_at is not None:
            d["updatedAt"] = self.updated_at
        return d


@dataclass
class NormalizedMessage:
    id: str
    session_id: str
    sequence_index: int
    role: MessageRole
    content: str
    created_at: str
    parent_id: str | None = None
    thinking: str | None = None
    model: str | None = None
    input_tokens: int | None = None
    output_tokens: int | None = None
    cache_read_tokens: int | None = None
    tool_calls: list[NormalizedToolCall] | None = None

    def to_dict(self) -> dict[str, Any]:
        d: dict[str, Any] = {
            "id": self.id,
            "sessionId": self.session_id,
            "sequenceIndex": self.sequence_index,
            "role": self.role,
            "content": self.content,
            "createdAt": self.created_at,
        }
        if self.parent_id is not None:
            d["parentId"] = self.parent_id
        if self.thinking is not None:
            d["thinking"] = self.thinking
        if self.model is not None:
            d["model"] = self.model
        if self.input_tokens is not None:
            d["inputTokens"] = self.input_tokens
        if self.output_tokens is not None:
            d["outputTokens"] = self.output_tokens
        if self.cache_read_tokens is not None:
            d["cacheReadTokens"] = self.cache_read_tokens
        if self.tool_calls:
            d["toolCalls"] = [tc.to_dict() for tc in self.tool_calls]
        return d


@dataclass
class NormalizedSession:
    id: str
    external_id: str
    provider: ProviderId
    device_id: str
    account_label: str
    title: str
    message_count: int
    total_input_tokens: int
    total_output_tokens: int
    total_cache_read_tokens: int
    started_at: str
    last_message_at: str
    source_file: str
    content_hash: str
    project_path: str | None = None
    git_branch: str | None = None
    model_primary: str | None = None
    artifacts: list[NormalizedArtifact] | None = None

    def to_dict(self, include_artifacts: bool = True) -> dict[str, Any]:
        d: dict[str, Any] = {
            "id": self.id,
            "externalId": self.external_id,
            "provider": self.provider,
            "deviceId": self.device_id,
            "accountLabel": self.account_label,
            "title": self.title,
            "projectPath": self.project_path,
            "gitBranch": self.git_branch,
            "modelPrimary": self.model_primary,
            "messageCount": self.message_count,
            "totalInputTokens": self.total_input_tokens,
            "totalOutputTokens": self.total_output_tokens,
            "totalCacheReadTokens": self.total_cache_read_tokens,
            "startedAt": self.started_at,
            "lastMessageAt": self.last_message_at,
            "sourceFile": self.source_file,
            "contentHash": self.content_hash,
        }
        if include_artifacts and self.artifacts:
            d["artifacts"] = [a.to_dict() for a in self.artifacts]
        return d


@dataclass
class SessionBundle:
    session: NormalizedSession
    messages: list[NormalizedMessage]


@dataclass
class ProviderDetectionResult:
    provider: ProviderId
    display_name: str
    detected: bool
    base_dir: str
    session_count: int

    def to_dict(self) -> dict[str, Any]:
        return {
            "provider": self.provider,
            "displayName": self.display_name,
            "detected": self.detected,
            "baseDir": self.base_dir,
            "sessionCount": self.session_count,
        }


@dataclass
class DiscoveredSessionFile:
    provider: ProviderId
    external_id: str
    file_path: str
    mtime_ms: float
    size: int
    project_path: str | None = None
    artifacts_dir: str | None = None


class StorageAdapter(Protocol):
    name: str

    def connect(self) -> None: ...
    def upsert_session(self, session: NormalizedSession) -> None: ...
    def upsert_messages(self, session_id: str, messages: list[NormalizedMessage]) -> None: ...
    def close(self) -> None: ...
