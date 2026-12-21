from __future__ import annotations

import json
import os
import re
import sqlite3
from datetime import datetime, timezone
from pathlib import Path
from typing import Any
from urllib.parse import unquote

from ..config import get_imports_dir
from ..redact import sanitize_text, sanitize_value
from ..types import (
    DiscoveredSessionFile,
    NormalizedMessage,
    NormalizedSession,
    NormalizedToolCall,
    ProviderDetectionResult,
    ProviderId,
    SessionBundle,
)
from .utils import compute_content_hash, derive_title, iso_from_mtime, read_jsonl_lines


def _to_iso(ts: Any, fallback: str) -> str:
    if isinstance(ts, (int, float)):
        ms = ts if ts > 1e12 else ts * 1000.0
        try:
            return datetime.fromtimestamp(ms / 1000.0, tz=timezone.utc).isoformat().replace("+00:00", "Z")
        except Exception:
            pass
    if isinstance(ts, str) and ts.strip():
        return ts.strip()
    return fallback


class CursorProvider:
    id: ProviderId = "cursor"
    display_name = "Cursor"

    def __init__(self, custom_path: str | None = None) -> None:
        self.custom_path = custom_path

    def _search_dirs(self) -> list[Path]:
        if self.custom_path:
            return [Path(self.custom_path)]
        env = os.environ.get("CURSOR_DATA_DIR")
        if env:
            return [Path(env)]
        home = Path.home()
        dirs = [home / ".cursor" / "chats"]
        if os.name == "nt":
            appdata = Path(os.environ.get("APPDATA") or (home / "AppData" / "Roaming"))
            dirs.append(appdata / "Cursor" / "User" / "workspaceStorage")
        elif os.uname().sysname.lower() == "darwin":
            dirs.append(home / "Library" / "Application Support" / "Cursor" / "User" / "workspaceStorage")
        else:
            dirs.append(home / ".config" / "Cursor" / "User" / "workspaceStorage")
        return dirs

    def get_base_dir(self) -> str:
        return str(self._search_dirs()[0])

    @staticmethod
    def _read_vscdb_tabs(vscdb_path: Path) -> list[dict[str, Any]]:
        try:
            conn = sqlite3.connect(f"file:{vscdb_path}?mode=ro", uri=True)
            try:
                rows = conn.execute(
                    "SELECT value FROM ItemTable WHERE key IN ('workbench.panel.aichat.view.aichat.chatdata', 'composer.composerData')"
                ).fetchall()
                tabs: list[dict[str, Any]] = []
                for (val,) in rows:
                    if not isinstance(val, str) or not val.strip():
                        continue
                    try:
                        obj = json.loads(val)
                        if isinstance(obj.get("tabs"), list):
                            tabs.extend(obj["tabs"])
                        if isinstance(obj.get("allComposers"), list):
                            tabs.extend(obj["allComposers"])
                    except Exception:
                        continue
                return tabs
            finally:
                conn.close()
        except Exception:
            return []

    @staticmethod
    def _read_workspace_folder(ws_json: Path) -> str | None:
        if not ws_json.exists():
            return None
        try:
            obj = json.loads(ws_json.read_text(encoding="utf-8"))
            uri = str(obj.get("folder") or obj.get("workspace") or "")
            if uri.startswith("file:///"):
                dec = unquote(uri[8:])
                if os.name == "nt" and re.match(r"^[a-zA-Z]:", dec):
                    return dec.replace("/", "\\")
                return f"/{dec}"
            return uri or None
        except Exception:
            return None

    def detect(self) -> ProviderDetectionResult:
        dirs = self._search_dirs()
        existing = next((d for d in dirs if d.exists()), dirs[0])
        files = self.discover() if existing.exists() else []
        return ProviderDetectionResult(
            provider=self.id,
            display_name=self.display_name,
            detected=existing.exists() and len(files) > 0,
            base_dir=str(existing),
            session_count=len(files),
        )

    def discover(self) -> list[DiscoveredSessionFile]:
        results: list[DiscoveredSessionFile] = []
        seen: set[str] = set()
        for root_dir in self._search_dirs():
            if not root_dir.exists():
                continue
            for p in root_dir.rglob("*"):
                if not p.is_file():
                    continue
                sp = str(p)
                if sp in seen:
                    continue
                if p.name == "state.vscdb":
                    tabs = self._read_vscdb_tabs(p)
                    if not any((t.get("bubbles") or t.get("conversation")) for t in tabs):
                        continue
                    seen.add(sp)
                    st = p.stat()
                    results.append(
                        DiscoveredSessionFile(
                            provider=self.id,
                            external_id=f"ws-{p.parent.name}",
                            file_path=sp,
                            mtime_ms=st.st_mtime * 1000.0,
                            size=st.st_size,
                            project_path=self._read_workspace_folder(p.parent / "workspace.json"),
                        )
                    )
                elif p.suffix in (".json", ".jsonl") and p.name != "workspace.json":
                    st = p.stat()
                    if st.st_size == 0:
                        continue
                    seen.add(sp)
                    results.append(
                        DiscoveredSessionFile(
                            provider=self.id,
                            external_id=p.stem,
                            file_path=sp,
                            mtime_ms=st.st_mtime * 1000.0,
                            size=st.st_size,
                        )
                    )
        results.sort(key=lambda x: x.mtime_ms, reverse=True)
        return results

    def parse(self, file: DiscoveredSessionFile, device_id: str, account_label: str, redact: bool) -> SessionBundle | None:
        sid = f"{self.id}:{device_id}:{file.external_id}"
        fallback = iso_from_mtime(file.mtime_ms)
        tabs: list[dict[str, Any]] = []
        project_path = file.project_path
        custom_title: str | None = None

        p = Path(file.file_path)
        if p.name == "state.vscdb":
            tabs = self._read_vscdb_tabs(p)
        elif p.suffix == ".jsonl":
            lines = read_jsonl_lines(p)
            for l in lines:
                if l.get("title") and not custom_title:
                    custom_title = str(l["title"])
                if l.get("cwd") and not project_path:
                    project_path = str(l["cwd"])
            tabs = [{"bubbles": lines}]
        else:
            try:
                obj = json.loads(p.read_text(encoding="utf-8"))
            except Exception:
                return None
            custom_title = obj.get("title") or obj.get("chatTitle")
            project_path = obj.get("projectPath") or obj.get("cwd") or project_path
            tabs = obj.get("tabs") if isinstance(obj.get("tabs"), list) else [{"bubbles": obj.get("bubbles") or obj.get("messages") or []}]

        messages: list[NormalizedMessage] = []
        first_user: str | None = None
        model_primary: str | None = None

        for tab in tabs:
            if not custom_title and (tab.get("chatTitle") or tab.get("name")):
                custom_title = str(tab.get("chatTitle") or tab.get("name"))
            for b in tab.get("bubbles") or tab.get("conversation") or []:
                btype = b.get("type")
                brole = str(b.get("role") or "").lower()
                is_user = btype in (1, "user") or brole in ("user", "human")
                role = "user" if is_user else "assistant"
                raw_text = str(b.get("text") or b.get("rawText") or b.get("content") or "").strip()
                if not raw_text and b.get("richText"):
                    raw_text = re.sub(r"<[^>]+>", " ", str(b["richText"])).strip()
                think_raw = b.get("thinking")
                think_str = think_raw if isinstance(think_raw, str) else (think_raw or {}).get("text") if isinstance(think_raw, dict) else None
                thinking = sanitize_text(str(think_str).strip(), redact=redact) if think_str else None

                tcs: list[NormalizedToolCall] = []
                tfd = b.get("toolFormerData")
                if isinstance(tfd, dict) and tfd.get("name"):
                    tcs.append(
                        NormalizedToolCall(
                            name=str(tfd["name"]),
                            status=tfd.get("status"),
                            input=sanitize_value(tfd.get("rawArgs"), redact),
                            output=sanitize_text(str(tfd["result"]), redact=redact) if tfd.get("result") else None,
                        )
                    )

                if not raw_text and not thinking and not tcs:
                    continue
                clean = sanitize_text(raw_text, redact=redact)
                if role == "user" and not first_user and clean:
                    first_user = clean
                model = b.get("model") or b.get("modelType")
                if model and not model_primary:
                    model_primary = str(model)

                messages.append(
                    NormalizedMessage(
                        id=f"{sid}:m:{len(messages)}",
                        session_id=sid,
                        sequence_index=len(messages),
                        role=role,
                        content=clean,
                        thinking=thinking,
                        model=model,
                        tool_calls=tcs or None,
                        created_at=_to_iso(b.get("timestamp") or b.get("createdAt"), fallback),
                    )
                )

        if not messages:
            return None
        title = sanitize_text(custom_title or derive_title(first_user, f"Cursor {file.external_id[:12]}"), redact=redact)
        chash = compute_content_hash(messages, redact, {"title": title})
        return SessionBundle(
            session=NormalizedSession(
                id=sid,
                external_id=file.external_id,
                provider=self.id,
                device_id=device_id,
                account_label=account_label,
                title=title,
                project_path=project_path,
                model_primary=model_primary,
                message_count=len(messages),
                total_input_tokens=0,
                total_output_tokens=0,
                total_cache_read_tokens=0,
                started_at=messages[0].created_at,
                last_message_at=messages[-1].created_at,
                source_file=file.file_path,
                content_hash=chash,
            ),
            messages=messages,
        )


class GeminiCliProvider:
    id: ProviderId = "gemini-cli"
    display_name = "Gemini CLI"

    def __init__(self, custom_path: str | None = None) -> None:
        self.custom_path = custom_path

    def get_base_dir(self) -> str:
        if self.custom_path:
            return self.custom_path
        return os.environ.get("GEMINI_CLI_HOME") or str(Path.home() / ".gemini" / "tmp")

    def detect(self) -> ProviderDetectionResult:
        base = Path(self.get_base_dir())
        files = self.discover() if base.exists() else []
        return ProviderDetectionResult(
            provider=self.id,
            display_name=self.display_name,
            detected=base.exists() and len(files) > 0,
            base_dir=str(base),
            session_count=len(files),
        )

    def discover(self) -> list[DiscoveredSessionFile]:
        base = Path(self.get_base_dir())
        if not base.exists():
            return []
        results: list[DiscoveredSessionFile] = []
        for p in base.rglob("session-*.json"):
            if not p.is_file():
                continue
            st = p.stat()
            if st.st_size == 0:
                continue
            results.append(
                DiscoveredSessionFile(
                    provider=self.id,
                    external_id=p.stem,
                    file_path=str(p),
                    mtime_ms=st.st_mtime * 1000.0,
                    size=st.st_size,
                )
            )
        results.sort(key=lambda x: x.mtime_ms, reverse=True)
        return results

    def parse(self, file: DiscoveredSessionFile, device_id: str, account_label: str, redact: bool) -> SessionBundle | None:
        try:
            parsed = json.loads(Path(file.file_path).read_text(encoding="utf-8"))
        except Exception:
            return None
        sid = f"{self.id}:{device_id}:{file.external_id}"
        fallback = iso_from_mtime(file.mtime_ms)
        messages: list[NormalizedMessage] = []
        first_user: str | None = None
        total_in = 0
        total_out = 0
        total_cache = 0
        model_primary: str | None = None

        for i, m in enumerate(parsed.get("messages") or []):
            rt = str(m.get("type") or m.get("role") or "").lower()
            role = "user" if rt in ("user", "human") else "system" if rt in ("info", "system", "error") else "assistant"
            raw_c = m.get("content")
            if isinstance(raw_c, str):
                text = raw_c
            elif isinstance(raw_c, list):
                text = "\n".join(str(x.get("text") or "") for x in raw_c if isinstance(x, dict))
            else:
                text = ""
            clean = sanitize_text(text.strip(), redact=redact)

            thoughts = m.get("thoughts")
            thinking: str | None = None
            if isinstance(thoughts, list) and thoughts:
                joined = "\n".join(
                    ": ".join(filter(None, [t.get("subject"), t.get("description")]))
                    for t in thoughts
                    if isinstance(t, dict)
                ).strip()
                if joined:
                    thinking = sanitize_text(joined, redact=redact)

            tcs: list[NormalizedToolCall] = []
            for tc in m.get("toolCalls") or []:
                if not isinstance(tc, dict):
                    continue
                out_raw = tc.get("resultDisplay") if tc.get("resultDisplay") is not None else tc.get("result")
                out_str = sanitize_text(out_raw if isinstance(out_raw, str) else json.dumps(out_raw), redact=redact) if out_raw is not None else None
                tcs.append(
                    NormalizedToolCall(
                        id=tc.get("id"),
                        name=str(tc.get("name") or "tool"),
                        status=tc.get("status"),
                        input=sanitize_value(tc.get("args"), redact),
                        output=out_str,
                    )
                )

            if not clean and not thinking and not tcs:
                continue
            if role == "user" and not first_user and clean:
                first_user = clean

            toks = m.get("tokens") or {}
            ti = int(toks.get("input") or 0)
            to = int(toks.get("output") or 0)
            tc_tok = int(toks.get("cached") or 0)
            total_in += ti
            total_out += to
            total_cache += tc_tok
            if m.get("model") and not model_primary:
                model_primary = str(m["model"])

            messages.append(
                NormalizedMessage(
                    id=str(m.get("id") or f"{sid}:m:{i}"),
                    session_id=sid,
                    sequence_index=len(messages),
                    role=role,
                    content=clean,
                    thinking=thinking,
                    model=m.get("model"),
                    input_tokens=ti or None,
                    output_tokens=to or None,
                    cache_read_tokens=tc_tok or None,
                    tool_calls=tcs or None,
                    created_at=str(m.get("timestamp") or fallback),
                )
            )

        if not messages:
            return None
        title = sanitize_text(derive_title(first_user, f"Gemini CLI {file.external_id}"), redact=redact)
        chash = compute_content_hash(messages, redact, {"title": title})
        proj = parsed.get("cwd") or (f"gemini:{str(parsed['projectHash'])[:10]}" if parsed.get("projectHash") else None)
        return SessionBundle(
            session=NormalizedSession(
                id=sid,
                external_id=file.external_id,
                provider=self.id,
                device_id=device_id,
                account_label=account_label,
                title=title,
                project_path=proj,
                model_primary=model_primary or "gemini-cli",
                message_count=len(messages),
                total_input_tokens=total_in,
                total_output_tokens=total_out,
                total_cache_read_tokens=total_cache,
                started_at=str(parsed.get("startTime") or messages[0].created_at),
                last_message_at=str(parsed.get("lastUpdated") or messages[-1].created_at),
                source_file=file.file_path,
                content_hash=chash,
            ),
            messages=messages,
        )


class CopilotCliProvider:
    id: ProviderId = "copilot-cli"
    display_name = "GitHub Copilot CLI"

    def __init__(self, custom_path: str | None = None) -> None:
        self.custom_path = custom_path

    def get_base_dir(self) -> str:
        if self.custom_path:
            return self.custom_path
        return os.environ.get("COPILOT_HOME") or str(Path.home() / ".copilot")

    def detect(self) -> ProviderDetectionResult:
        base = Path(self.get_base_dir())
        files = self.discover() if base.exists() else []
        return ProviderDetectionResult(
            provider=self.id,
            display_name=self.display_name,
            detected=base.exists() and len(files) > 0,
            base_dir=str(base),
            session_count=len(files),
        )

    def discover(self) -> list[DiscoveredSessionFile]:
        base = Path(self.get_base_dir())
        if not base.exists():
            return []
        seen: set[str] = set()
        results: list[DiscoveredSessionFile] = []
        for sub in [base / "session-state", base / "sessions", base / "history", base]:
            if not sub.exists():
                continue
            for p in sub.rglob("*"):
                if not p.is_file() or str(p) in seen:
                    continue
                if p.suffix not in (".jsonl", ".json") or p.name in ("config.json", "mcp-config.json"):
                    continue
                if "logs" in p.parts or "cache" in p.parts:
                    continue
                st = p.stat()
                if st.st_size == 0:
                    continue
                seen.add(str(p))
                results.append(
                    DiscoveredSessionFile(
                        provider=self.id,
                        external_id=p.stem,
                        file_path=str(p),
                        mtime_ms=st.st_mtime * 1000.0,
                        size=st.st_size,
                    )
                )
        results.sort(key=lambda x: x.mtime_ms, reverse=True)
        return results

    def parse(self, file: DiscoveredSessionFile, device_id: str, account_label: str, redact: bool) -> SessionBundle | None:
        p = Path(file.file_path)
        if p.suffix == ".jsonl":
            lines = read_jsonl_lines(p)
        else:
            try:
                obj = json.loads(p.read_text(encoding="utf-8"))
                lines = obj if isinstance(obj, list) else (obj.get("events") or obj.get("messages") or [])
            except Exception:
                return None
        if not lines:
            return None

        sid = f"{self.id}:{device_id}:{file.external_id}"
        fallback = iso_from_mtime(file.mtime_ms)
        project_path: str | None = None
        git_branch: str | None = None
        model_primary: str | None = None
        first_user: str | None = None
        total_in = 0
        total_out = 0
        total_cache = 0
        messages: list[NormalizedMessage] = []

        for ev in lines:
            t = str(ev.get("type") or ev.get("role") or "").lower()
            data = ev.get("data") if isinstance(ev.get("data"), dict) else {}
            if data.get("cwd") or data.get("workingDirectory"):
                project_path = str(data.get("cwd") or data.get("workingDirectory"))
            if data.get("branch"):
                git_branch = str(data["branch"])
            if data.get("model") or ev.get("model"):
                model_primary = str(data.get("model") or ev.get("model"))
            usage = data.get("usage")
            if isinstance(usage, dict):
                total_in += int(usage.get("inputTokens") or 0)
                total_out += int(usage.get("outputTokens") or 0)
                total_cache += int(usage.get("cacheReadTokens") or 0)
            if t in ("session.start", "session_start", "assistant.turn_start"):
                continue
            if "tool.execution" in t:
                err = data.get("error")
                res = data.get("result")
                out_str = sanitize_text(str(err), redact=redact) if err else (
                    sanitize_text(res if isinstance(res, str) else json.dumps(res), redact=redact) if res is not None else None
                )
                tc = NormalizedToolCall(
                    name=str(data.get("toolName") or "tool"),
                    status="error" if err else "ok",
                    input=sanitize_value(data.get("arguments"), redact),
                    output=out_str,
                )
                messages.append(
                    NormalizedMessage(
                        id=str(ev.get("id") or f"{sid}:m:{len(messages)}"),
                        session_id=sid,
                        sequence_index=len(messages),
                        role="tool",
                        content="",
                        tool_calls=[tc],
                        created_at=str(ev.get("timestamp") or fallback),
                    )
                )
                continue

            text = str(data.get("content") or data.get("prompt") or data.get("message") or ev.get("content") or "").strip()
            if not text:
                continue
            role = "user" if t in ("user", "user.message", "human") else "system" if t == "system" else "assistant"
            clean = sanitize_text(text, redact=redact)
            if role == "user" and not first_user:
                first_user = clean
            messages.append(
                NormalizedMessage(
                    id=str(ev.get("id") or f"{sid}:m:{len(messages)}"),
                    session_id=sid,
                    sequence_index=len(messages),
                    role=role,
                    content=clean,
                    model=data.get("model") or ev.get("model"),
                    created_at=str(ev.get("timestamp") or fallback),
                )
            )

        if not messages:
            return None
        title = sanitize_text(derive_title(first_user, f"Copilot CLI {file.external_id[:12]}"), redact=redact)
        chash = compute_content_hash(messages, redact, {"title": title})
        return SessionBundle(
            session=NormalizedSession(
                id=sid,
                external_id=file.external_id,
                provider=self.id,
                device_id=device_id,
                account_label=account_label,
                title=title,
                project_path=project_path,
                git_branch=git_branch,
                model_primary=model_primary or "copilot-cli",
                message_count=len(messages),
                total_input_tokens=total_in,
                total_output_tokens=total_out,
                total_cache_read_tokens=total_cache,
                started_at=messages[0].created_at,
                last_message_at=messages[-1].created_at,
                source_file=file.file_path,
                content_hash=chash,
            ),
            messages=messages,
        )


class ImportedHistoryProvider:
    def __init__(self, provider: Literal["chatgpt", "claude-web"], custom_path: str | None = None) -> None:
        self.id: ProviderId = provider
        self.display_name = "ChatGPT Import" if provider == "chatgpt" else "Claude.ai Import"
        self.custom_path = custom_path

    def get_base_dir(self) -> str:
        return self.custom_path or str(get_imports_dir() / self.id)

    def detect(self) -> ProviderDetectionResult:
        base = Path(self.get_base_dir())
        files = self.discover() if base.exists() else []
        return ProviderDetectionResult(
            provider=self.id,
            display_name=self.display_name,
            detected=base.exists() and len(files) > 0,
            base_dir=str(base),
            session_count=len(files),
        )

    def discover(self) -> list[DiscoveredSessionFile]:
        base = Path(self.get_base_dir())
        if not base.exists():
            return []
        results: list[DiscoveredSessionFile] = []
        for p in base.glob("*.json"):
            st = p.stat()
            if st.st_size == 0:
                continue
            results.append(
                DiscoveredSessionFile(
                    provider=self.id,
                    external_id=p.stem,
                    file_path=str(p),
                    mtime_ms=st.st_mtime * 1000.0,
                    size=st.st_size,
                    project_path=f"import:{self.id}",
                )
            )
        results.sort(key=lambda x: x.mtime_ms, reverse=True)
        return results

    def parse(self, file: DiscoveredSessionFile, device_id: str, account_label: str, redact: bool) -> SessionBundle | None:
        try:
            obj = json.loads(Path(file.file_path).read_text(encoding="utf-8"))
        except Exception:
            return None
        sess_raw = obj.get("session")
        msgs_raw = obj.get("messages")
        if not isinstance(sess_raw, dict) or not isinstance(msgs_raw, list) or not msgs_raw:
            return None
        sid = f"{self.id}:{device_id}:{file.external_id}"
        messages: list[NormalizedMessage] = []
        for i, m in enumerate(msgs_raw):
            messages.append(
                NormalizedMessage(
                    id=f"{sid}:m:{i}",
                    session_id=sid,
                    sequence_index=i,
                    role=m.get("role") or "user",
                    content=sanitize_text(str(m.get("content") or ""), redact=redact),
                    thinking=sanitize_text(str(m["thinking"]), redact=redact) if m.get("thinking") else None,
                    model=m.get("model"),
                    created_at=str(m.get("createdAt") or iso_from_mtime(file.mtime_ms)),
                )
            )
        title = sanitize_text(str(sess_raw.get("title") or file.external_id), redact=redact)
        chash = compute_content_hash(messages, redact, {"title": title})
        return SessionBundle(
            session=NormalizedSession(
                id=sid,
                external_id=file.external_id,
                provider=self.id,
                device_id=device_id,
                account_label=account_label,
                title=title,
                project_path=sess_raw.get("projectPath") or f"import:{self.id}",
                model_primary=sess_raw.get("modelPrimary"),
                message_count=len(messages),
                total_input_tokens=0,
                total_output_tokens=0,
                total_cache_read_tokens=0,
                started_at=str(sess_raw.get("startedAt") or messages[0].created_at),
                last_message_at=str(sess_raw.get("lastMessageAt") or messages[-1].created_at),
                source_file=file.file_path,
                content_hash=chash,
            ),
            messages=messages,
        )
