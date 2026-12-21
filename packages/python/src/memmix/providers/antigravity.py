from __future__ import annotations

import json
import os
from pathlib import Path

from ..redact import sanitize_text, sanitize_value
from ..types import (
    DiscoveredSessionFile,
    NormalizedArtifact,
    NormalizedMessage,
    NormalizedSession,
    NormalizedToolCall,
    ProviderDetectionResult,
    SessionBundle,
)
from .utils import compute_content_hash, derive_title, iso_from_mtime, read_jsonl_lines, sha256


class AntigravityProvider:
    id = "antigravity"
    display_name = "Antigravity"

    def __init__(self, custom_path: str | None = None) -> None:
        self.custom_path = custom_path

    def get_base_dir(self) -> Path:
        return Path(
            self.custom_path
            or os.environ.get("MEMMIX_ANTIGRAVITY_DIR")
            or (Path.home() / ".gemini" / "antigravity")
        )

    def detect(self) -> ProviderDetectionResult:
        base_dir = self.get_base_dir()
        brain_dir = base_dir / "brain"
        if not brain_dir.exists():
            return ProviderDetectionResult(
                provider="antigravity", display_name=self.display_name, detected=False, base_dir=str(base_dir), session_count=0
            )
        files = self.discover()
        return ProviderDetectionResult(
            provider="antigravity",
            display_name=self.display_name,
            detected=True,
            base_dir=str(base_dir),
            session_count=len(files),
        )

    def discover(self) -> list[DiscoveredSessionFile]:
        brain_dir = self.get_base_dir() / "brain"
        if not brain_dir.exists():
            return []
        discovered: list[DiscoveredSessionFile] = []
        for entry in brain_dir.iterdir():
            if not entry.is_dir() or entry.name.startswith("."):
                continue
            full_log = entry / ".system_generated" / "logs" / "transcript_full.jsonl"
            compact_log = entry / ".system_generated" / "logs" / "transcript.jsonl"
            log_path = full_log if full_log.exists() else compact_log if compact_log.exists() else None
            if not log_path:
                continue
            stat = log_path.stat()
            discovered.append(
                DiscoveredSessionFile(
                    provider="antigravity",
                    external_id=entry.name,
                    file_path=str(log_path),
                    mtime_ms=stat.st_mtime * 1000.0,
                    size=stat.st_size,
                    artifacts_dir=str(entry),
                )
            )
        return sorted(discovered, key=lambda d: d.mtime_ms, reverse=True)

    def parse(self, file: DiscoveredSessionFile, device_id: str, account_label: str, redact: bool) -> SessionBundle | None:
        lines = read_jsonl_lines(file.file_path)
        if not lines:
            return None

        session_id = f"antigravity:{device_id}:{file.external_id}"
        messages: list[NormalizedMessage] = []
        total_in = total_out = total_cache = 0
        first_user_prompt: str | None = None
        primary_model: str | None = None

        for i, line in enumerate(lines):
            raw_source = str(line.get("source") or "").lower()
            raw_type = str(line.get("type") or "").lower()
            if raw_source in ("user_explicit", "user", "human") or raw_type == "user_input":
                role = "user"
            elif raw_source == "system" or raw_type in ("system_message", "checkpoint"):
                role = "system"
            elif raw_source == "tool" or (raw_source == "model" and raw_type == "generic"):
                role = "tool"
            else:
                role = "assistant"

            raw_content = str(line.get("content") or "")
            if role == "user":
                raw_content = raw_content.strip()
                if raw_content.upper().startswith("<USER_REQUEST>"):
                    raw_content = raw_content[len("<USER_REQUEST>"):].lstrip()
                if raw_content.upper().endswith("</USER_REQUEST>"):
                    raw_content = raw_content[:-len("</USER_REQUEST>")].rstrip()
            elif raw_type == "checkpoint" and raw_content.strip():
                raw_content = f"[Compaction Summary]\n\n{raw_content.strip()}"

            content = sanitize_text(raw_content, redact=redact)
            raw_thinking = line.get("thinking")
            thinking = sanitize_text(raw_thinking, redact=redact) if isinstance(raw_thinking, str) and raw_thinking.strip() else None

            if role == "user" and not first_user_prompt and content.strip():
                first_user_prompt = content
            if line.get("model") and not primary_model:
                primary_model = str(line["model"])

            in_tok = line.get("input_tokens") if isinstance(line.get("input_tokens"), int) else 0
            out_tok = line.get("output_tokens") if isinstance(line.get("output_tokens"), int) else 0
            cache_tok = line.get("cache_read_tokens") if isinstance(line.get("cache_read_tokens"), int) else 0
            total_in += in_tok
            total_out += out_tok
            total_cache += cache_tok

            raw_tcs = line.get("tool_calls")
            tool_calls: list[NormalizedToolCall] | None = None
            if isinstance(raw_tcs, list):
                tool_calls = []
                for tc in raw_tcs:
                    if not isinstance(tc, dict):
                        continue
                    out_val = tc.get("output") if "output" in tc else tc.get("result")
                    out_str = None
                    if isinstance(out_val, str):
                        out_str = sanitize_text(out_val, redact=redact, max_bytes=65_536)
                    elif out_val is not None:
                        out_str = sanitize_text(json.dumps(out_val, indent=2), redact=redact, max_bytes=65_536)
                    tool_calls.append(
                        NormalizedToolCall(
                            id=tc.get("id"),
                            name=str(tc.get("name") or tc.get("tool_name") or "tool"),
                            status=tc.get("status"),
                            input=sanitize_value(tc.get("input") or tc.get("arguments") or tc.get("args"), redact),
                            output=out_str,
                        )
                    )

            seq = line.get("step_index") if isinstance(line.get("step_index"), int) else i
            messages.append(
                NormalizedMessage(
                    id=f"{session_id}#{seq}",
                    session_id=session_id,
                    sequence_index=seq,
                    role=role,  # type: ignore[arg-type]
                    content=content,
                    thinking=thinking,
                    model=line.get("model"),
                    input_tokens=in_tok or None,
                    output_tokens=out_tok or None,
                    cache_read_tokens=cache_tok or None,
                    tool_calls=tool_calls or None,
                    created_at=str(line.get("created_at") or iso_from_mtime(file.mtime_ms)),
                )
            )

        artifacts = self._read_artifacts(file.artifacts_dir, redact)
        started_at = messages[0].created_at
        last_msg_at = messages[-1].created_at
        title = sanitize_text(derive_title(first_user_prompt, f"Antigravity {file.external_id[:8]}"), redact=redact)
        content_hash = compute_content_hash(
            messages,
            redact,
            {"title": title, "artifacts": [[a.filename, sha256(a.content)] for a in artifacts]},
        )

        session = NormalizedSession(
            id=session_id,
            external_id=file.external_id,
            provider="antigravity",
            device_id=device_id,
            account_label=account_label,
            title=title,
            model_primary=primary_model,
            message_count=len(messages),
            total_input_tokens=total_in,
            total_output_tokens=total_out,
            total_cache_read_tokens=total_cache,
            started_at=started_at,
            last_message_at=last_msg_at,
            source_file=file.file_path,
            content_hash=content_hash,
            artifacts=artifacts or None,
        )
        return SessionBundle(session=session, messages=messages)

    def _read_artifacts(self, artifacts_dir: str | None, redact: bool) -> list[NormalizedArtifact]:
        if not artifacts_dir:
            return []
        artifacts: list[NormalizedArtifact] = []
        d = Path(artifacts_dir)
        if not d.exists():
            return []
        for entry in d.iterdir():
            if not entry.is_file() or not entry.name.endswith(".md"):
                continue
            stat = entry.stat()
            if stat.st_size > 512_000:
                continue
            artifacts.append(
                NormalizedArtifact(
                    filename=entry.name,
                    content=sanitize_text(entry.read_text(encoding="utf-8", errors="replace"), redact=redact),
                    updated_at=iso_from_mtime(stat.st_mtime * 1000.0),
                )
            )
        return artifacts
