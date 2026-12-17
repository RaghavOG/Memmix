from __future__ import annotations

import json
import os
import re
import socket
import subprocess
import time
import webbrowser
from dataclasses import asdict
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any, Callable
from urllib.parse import parse_qs, unquote, urlparse

from .config import get_config_path, get_state_path, load_config, load_sync_state
from .credentials import detect_credential_backend
from .handoff import build_handoff_markdown, perform_handoff
from .providers import detect_all_providers, get_provider_adapter
from .types import DiscoveredSessionFile, NormalizedMessage, ProviderId, SessionBundle

_MODEL_RATES = [
    (re.compile(r"opus", re.I), (15.0, 75.0, 1.5)),
    (re.compile(r"sonnet", re.I), (3.0, 15.0, 0.3)),
    (re.compile(r"haiku", re.I), (0.8, 4.0, 0.08)),
    (re.compile(r"gpt-5|codex", re.I), (2.5, 10.0, 0.625)),
    (re.compile(r"o3|o4", re.I), (2.0, 8.0, 0.5)),
    (re.compile(r"gemini.*flash", re.I), (0.15, 0.6, 0.04)),
    (re.compile(r"gemini", re.I), (1.25, 10.0, 0.31)),
]

_FAIL_RE = re.compile(r"\b(exit code [1-9]|command failed|traceback \(most recent call last\)|err_pnpm|syntaxerror|typeerror:)\b", re.I)


def estimate_cost_usd(model: str | None, input_tokens: int, output_tokens: int, cache_read_tokens: int = 0) -> float:
    rate = (2.5, 10.0, 0.5)
    if model:
        for pat, r in _MODEL_RATES:
            if pat.search(model):
                rate = r
                break
    cost = (
        (max(0, input_tokens) / 1_000_000.0) * rate[0]
        + (max(0, output_tokens) / 1_000_000.0) * rate[1]
        + (max(0, cache_read_tokens) / 1_000_000.0) * rate[2]
    )
    return round(cost, 4)


def _is_tool_failure(text: str | None, status: str | None) -> bool:
    if status and re.search(r"error|fail|canceled", status, re.I):
        return True
    if not text:
        return False
    return bool(_FAIL_RE.search(text[:600]))


def _parse_iso_ts(iso: str) -> float:
    try:
        return datetime.fromisoformat(iso.replace("Z", "+00:00")).timestamp() * 1000.0
    except Exception:
        return 0.0


def _serialize_message(m: NormalizedMessage) -> dict[str, Any]:
    out = m.to_dict()
    if m.thinking is not None:
        out["thinking"] = m.thinking
    if m.tool_calls is not None:
        out["toolCalls"] = [tc.to_dict() for tc in m.tool_calls]
    return out


class LocalSessionIndex:
    def __init__(self) -> None:
        self._cache: dict[str, dict[str, Any]] = {}
        self._last_refresh = 0.0

    def refresh(self, force: bool = False) -> None:
        now = time.time()
        if not force and (now - self._last_refresh) < 3.0 and self._cache:
            return

        config = load_config()
        raw_host = socket.gethostname().lower()
        device_id = (config or {}).get("deviceId") or re.sub(r"[^a-z0-9-_]", "-", raw_host)
        active_paths: set[str] = set()

        for pid in ("antigravity", "claude-code", "codex"):
            adapter = get_provider_adapter(pid, config)  # type: ignore[arg-type]
            account_label = (config or {}).get("providers", {}).get(pid, {}).get("accountLabel", "default")
            for f in adapter.discover():
                active_paths.add(f.file_path)
                prev = self._cache.get(f.file_path)
                if prev and prev["mtimeMs"] == f.mtime_ms and prev["size"] == f.size:
                    continue
                try:
                    bundle = adapter.parse(
                        f,
                        device_id=device_id,
                        account_label=account_label,
                        redact=(config or {}).get("redactSecrets", True),
                    )
                except Exception:
                    bundle = None
                if not bundle:
                    continue
                summary = self._summarize(f, bundle)
                blob = self._build_search_blob(summary, bundle.messages)
                self._cache[f.file_path] = {
                    "file": f,
                    "mtimeMs": f.mtime_ms,
                    "size": f.size,
                    "bundle": bundle,
                    "summary": summary,
                    "searchBlob": blob,
                }

        for k in list(self._cache.keys()):
            if k not in active_paths:
                del self._cache[k]
        self._last_refresh = time.time()

    def _summarize(self, f: DiscoveredSessionFile, bundle: SessionBundle) -> dict[str, Any]:
        s = bundle.session
        user_prompts = 0
        tool_calls = 0
        failed_tools = 0
        compactions = 0

        for m in bundle.messages:
            if m.role == "user" and m.content.strip():
                user_prompts += 1
            if m.role == "system" and m.content.startswith("[Compaction Summary]"):
                compactions += 1
            if m.tool_calls:
                for tc in m.tool_calls:
                    if tc.name not in ("tool_result", "function_call_output"):
                        tool_calls += 1
                    if _is_tool_failure(tc.output, tc.status):
                        failed_tools += 1
            if m.role == "tool" and not m.tool_calls and _is_tool_failure(m.content, None):
                failed_tools += 1

        return {
            "id": s.id,
            "externalId": s.external_id,
            "provider": s.provider,
            "deviceId": s.device_id,
            "accountLabel": s.account_label,
            "title": s.title,
            "projectPath": s.project_path,
            "gitBranch": s.git_branch,
            "modelPrimary": s.model_primary,
            "messageCount": len(bundle.messages),
            "userPromptCount": user_prompts,
            "toolCallCount": tool_calls,
            "failedToolCount": failed_tools,
            "compactionCount": compactions,
            "totalInputTokens": s.total_input_tokens,
            "totalOutputTokens": s.total_output_tokens,
            "totalCacheReadTokens": s.total_cache_read_tokens,
            "estimatedCostUsd": estimate_cost_usd(
                s.model_primary, s.total_input_tokens, s.total_output_tokens, s.total_cache_read_tokens
            ),
            "startedAt": s.started_at,
            "lastMessageAt": s.last_message_at,
            "mtimeMs": f.mtime_ms,
            "filePath": f.file_path,
            "artifactCount": len(s.artifacts or []),
        }

    def _build_search_blob(self, summary: dict[str, Any], messages: list[NormalizedMessage]) -> str:
        chunks = [
            str(summary.get("title") or ""),
            str(summary.get("projectPath") or ""),
            str(summary.get("gitBranch") or ""),
            str(summary.get("modelPrimary") or ""),
            str(summary.get("provider") or ""),
            str(summary.get("externalId") or ""),
        ]
        for m in messages:
            if m.content:
                chunks.append(m.content)
            if m.tool_calls:
                for tc in m.tool_calls:
                    chunks.append(tc.name)
                    if tc.output:
                        chunks.append(tc.output[:1024])
        return "\n".join(chunks).lower()

    def _sorted(self) -> list[dict[str, Any]]:
        return sorted(self._cache.values(), key=lambda e: _parse_iso_ts(e["summary"]["lastMessageAt"]), reverse=True)

    def list_sessions(self, provider: str | None = None, project: str | None = None, q: str | None = None) -> list[dict[str, Any]]:
        self.refresh()
        ql = q.strip().lower() if q else ""
        out = []
        for e in self._sorted():
            s = e["summary"]
            if provider and provider != "all" and s["provider"] != provider:
                continue
            if project and (s.get("projectPath") or "Unassigned") != project:
                continue
            if ql and ql not in e["searchBlob"]:
                continue
            out.append(s)
        return out

    def get_session_detail(self, sid: str) -> dict[str, Any] | None:
        self.refresh()
        for e in self._sorted():
            s = e["summary"]
            if s["id"] == sid or s["externalId"] == sid:
                bundle: SessionBundle = e["bundle"]
                session_dict = bundle.session.to_dict()
                if bundle.session.artifacts:
                    session_dict["artifacts"] = [asdict(a) for a in bundle.session.artifacts]
                return {
                    "session": session_dict,
                    "messages": [_serialize_message(m) for m in bundle.messages],
                    "summary": s,
                    "handoffMarkdown": build_handoff_markdown(bundle.session, bundle.messages, 80),
                    "_bundle": bundle,
                }
        return None

    def search_messages(self, query: str, limit: int = 60) -> dict[str, Any]:
        self.refresh()
        t0 = time.perf_counter()
        ql = query.strip().lower()
        entries = self._sorted()
        total_msgs = 0
        matches = []

        for e in entries:
            bundle: SessionBundle = e["bundle"]
            s = e["summary"]
            total_msgs += len(bundle.messages)
            if not ql or ql not in e["searchBlob"]:
                continue
            for m in bundle.messages:
                text = m.content or ""
                idx = text.lower().find(ql)
                if idx != -1:
                    start = max(0, idx - 70)
                    end = min(len(text), idx + len(ql) + 130)
                    snippet = f"{'...' if start > 0 else ''}{text[start:end]}{'...' if end < len(text) else ''}"
                    matches.append(
                        {
                            "sessionId": s["id"],
                            "externalId": s["externalId"],
                            "provider": s["provider"],
                            "title": s["title"],
                            "projectPath": s.get("projectPath"),
                            "messageId": m.id,
                            "role": m.role,
                            "createdAt": m.created_at,
                            "snippet": snippet,
                        }
                    )
                    if len(matches) >= limit:
                        break
            if len(matches) >= limit:
                break

        return {
            "query": query,
            "totalSessionsSearched": len(entries),
            "totalMessagesSearched": total_msgs,
            "elapsedMs": round((time.perf_counter() - t0) * 1000.0, 2),
            "matches": matches,
        }

    def get_projects(self) -> list[dict[str, Any]]:
        self.refresh()
        groups: dict[str, dict[str, Any]] = {}
        for e in self._sorted():
            s = e["summary"]
            key = s.get("projectPath") or "Global / Workspace Unassigned"
            parts = [p for p in re.split(r"[\\/]", key) if p]
            name = parts[-1] if parts else key
            if key not in groups:
                groups[key] = {
                    "projectPath": key,
                    "name": name,
                    "sessionCount": 1,
                    "messageCount": s["messageCount"],
                    "totalTokens": s["totalInputTokens"] + s["totalOutputTokens"],
                    "estimatedCostUsd": s["estimatedCostUsd"],
                    "providers": [s["provider"]],
                    "lastActiveAt": s["lastMessageAt"],
                    "latestSessionId": s["id"],
                }
            else:
                g = groups[key]
                g["sessionCount"] += 1
                g["messageCount"] += s["messageCount"]
                g["totalTokens"] += s["totalInputTokens"] + s["totalOutputTokens"]
                g["estimatedCostUsd"] = round(g["estimatedCostUsd"] + s["estimatedCostUsd"], 4)
                if s["provider"] not in g["providers"]:
                    g["providers"].append(s["provider"])
        return list(groups.values())

    def get_overview(self, range_str: str = "7") -> dict[str, Any]:
        self.refresh()
        config = load_config()
        state = load_sync_state()
        detected = [d.to_dict() for d in detect_all_providers(config)]
        entries = self._sorted()
        now_ms = time.time() * 1000.0
        days = 36500 if range_str == "all" else int(range_str or "7")
        cutoff_ms = now_ms - days * 86_400_000.0
        in_range = [e for e in entries if _parse_iso_ts(e["summary"]["lastMessageAt"]) >= cutoff_ms]

        total_turns = total_in = total_out = total_cache = total_tools = total_failed = total_compactions = 0
        total_cost = 0.0
        model_agg: dict[str, dict[str, Any]] = {}
        prov_agg: dict[str, dict[str, Any]] = {}
        tool_agg: dict[str, dict[str, Any]] = {}
        day_buckets: dict[str, dict[str, Any]] = {}
        hour_buckets = [{"hour": h, "messages": 0} for h in range(24)]

        for e in in_range:
            s = e["summary"]
            bundle: SessionBundle = e["bundle"]
            total_turns += s["userPromptCount"]
            total_in += s["totalInputTokens"]
            total_out += s["totalOutputTokens"]
            total_cache += s["totalCacheReadTokens"]
            total_cost += s["estimatedCostUsd"]
            total_tools += s["toolCallCount"]
            total_failed += s["failedToolCount"]
            total_compactions += s["compactionCount"]

            mk = s.get("modelPrimary") or "unknown-model"
            m_item = model_agg.setdefault(mk, {"model": mk, "sessions": 0, "tokens": 0, "costUsd": 0.0})
            m_item["sessions"] += 1
            m_item["tokens"] += s["totalInputTokens"] + s["totalOutputTokens"]
            m_item["costUsd"] = round(m_item["costUsd"] + s["estimatedCostUsd"], 4)

            pk = s["provider"]
            p_item = prov_agg.setdefault(pk, {"provider": pk, "sessions": 0, "tokens": 0, "costUsd": 0.0})
            p_item["sessions"] += 1
            p_item["tokens"] += s["totalInputTokens"] + s["totalOutputTokens"]
            p_item["costUsd"] = round(p_item["costUsd"] + s["estimatedCostUsd"], 4)

            dk = s["lastMessageAt"][:10]
            d_item = day_buckets.setdefault(dk, {"day": dk, "sessions": 0, "tokens": 0, "messages": 0})
            d_item["sessions"] += 1
            d_item["tokens"] += s["totalInputTokens"] + s["totalOutputTokens"]
            d_item["messages"] += s["messageCount"]

            for msg in bundle.messages:
                ts_ms = _parse_iso_ts(msg.created_at)
                if ts_ms and (now_ms - ts_ms) <= 86_400_000.0:
                    hr = datetime.fromtimestamp(ts_ms / 1000.0).hour
                    hour_buckets[hr]["messages"] += 1
                if msg.tool_calls:
                    for tc in msg.tool_calls:
                        if tc.name in ("tool_result", "function_call_output"):
                            continue
                        t_item = tool_agg.setdefault(tc.name, {"name": tc.name, "count": 0, "failures": 0})
                        t_item["count"] += 1
                        if _is_tool_failure(tc.output, tc.status):
                            t_item["failures"] += 1

        live_now = [{**e["summary"], "isLive": (now_ms - e["mtimeMs"]) <= 300_000.0} for e in entries if (now_ms - e["mtimeMs"]) <= 1_800_000.0][:3]
        if not live_now:
            live_now = [{**e["summary"], "isLive": False} for e in entries[:3]]

        continue_list = []
        seen_proj: set[str] = set()
        for e in entries:
            s = e["summary"]
            pk = f"{s['provider']}:{s.get('projectPath') or s['externalId']}"
            if pk in seen_proj:
                continue
            seen_proj.add(pk)
            continue_list.append(s)
            if len(continue_list) >= 6:
                break

        attention: list[dict[str, str]] = []
        if not config:
            attention.append({
                "severity": "warn",
                "title": "Backup storage not configured yet",
                "detail": "Run `memmix-py init` to enable GitHub / MongoDB / PostgreSQL sync across devices.",
                "actionView": "vault",
            })
        elif not state.get("lastSyncAt") or (now_ms - _parse_iso_ts(state["lastSyncAt"])) > 86_400_000.0:
            attention.append({
                "severity": "info",
                "title": "Pending local chats ready to sync",
                "detail": "Click Sync Now in Vault to back up your recent sessions.",
                "actionView": "vault",
            })
        if total_failed > 0:
            attention.append({
                "severity": "warn",
                "title": f"{total_failed} failed tool calls in selected window",
                "detail": "Inspect tool outputs inside Sessions to review errors.",
                "actionView": "sessions",
            })
        for dp in detected:
            if not dp["detected"]:
                attention.append({
                    "severity": "info",
                    "title": f"{dp['displayName']} folder not found",
                    "detail": f"Looked in {dp['baseDir']}",
                    "actionView": "vault",
                })

        raw_host = socket.gethostname().lower()
        return {
            "range": range_str,
            "deviceId": (config or {}).get("deviceId") or re.sub(r"[^a-z0-9-_]", "-", raw_host),
            "liveNow": live_now,
            "stats": {
                "sessions": len(in_range),
                "totalArchiveSessions": len(entries),
                "userTurns": total_turns,
                "totalTokens": total_in + total_out,
                "inputTokens": total_in,
                "outputTokens": total_out,
                "cacheReadTokens": total_cache,
                "estimatedCostUsd": round(total_cost, 2),
                "toolCalls": total_tools,
                "failedTools": total_failed,
                "compactions": total_compactions,
            },
            "continueList": continue_list,
            "spendByModel": sorted(model_agg.values(), key=lambda x: x["costUsd"], reverse=True)[:8],
            "spendByProvider": sorted(prov_agg.values(), key=lambda x: x["costUsd"], reverse=True),
            "topTools": sorted(tool_agg.values(), key=lambda x: x["count"], reverse=True)[:8],
            "dailyActivity": sorted(day_buckets.values(), key=lambda x: x["day"])[-14:],
            "hourlyActivity": hour_buckets,
            "attention": attention,
            "sources": detected,
            "vault": {
                "initialized": bool(config),
                "storage": (config or {}).get("storage", "local-only"),
                "redactSecrets": (config or {}).get("redactSecrets", True),
                "credentialBackend": detect_credential_backend(),
                "lastSyncAt": state.get("lastSyncAt"),
                "trackedFiles": len(state.get("files", {})),
                "configPath": str(get_config_path()),
                "statePath": str(get_state_path()),
                "config": config,
            },
        }


def load_local_ui_html() -> str:
    asset = Path(__file__).parent / "assets" / "local_ui.html"
    if asset.exists():
        return asset.read_text(encoding="utf-8")
    return "<html><body><h1>Memmix Local UI asset missing</h1></body></html>"


def start_local_server(
    port: int = 4545,
    open_browser: bool = True,
    sync_fn: Callable[[], None] | None = None,
) -> tuple[ThreadingHTTPServer, int, LocalSessionIndex]:
    index = LocalSessionIndex()
    index.refresh(force=True)
    ui_html = load_local_ui_html().encode("utf-8")

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, format: str, *args: Any) -> None:
            return

        def _send_json(self, code: int, payload: Any) -> None:
            body = json.dumps(payload).encode("utf-8")
            self.send_response(code)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Cache-Control", "no-store")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def _read_json(self) -> dict[str, Any]:
            length = int(self.headers.get("Content-Length", "0") or "0")
            raw = self.rfile.read(length).decode("utf-8").strip() if length > 0 else ""
            return json.loads(raw) if raw else {}

        def do_GET(self) -> None:
            parsed = urlparse(self.path)
            path = parsed.path
            qs = parse_qs(parsed.query)
            try:
                if path in ("/", "/index.html"):
                    self.send_response(200)
                    self.send_header("Content-Type", "text/html; charset=utf-8")
                    self.send_header("Cache-Control", "no-store")
                    self.send_header("Content-Length", str(len(ui_html)))
                    self.end_headers()
                    self.wfile.write(ui_html)
                elif path == "/api/health":
                    self._send_json(200, {"ok": True, "mode": "local"})
                elif path == "/api/overview":
                    r = (qs.get("range") or ["7"])[0]
                    self._send_json(200, index.get_overview(r))
                elif path == "/api/sessions":
                    prov = (qs.get("provider") or [None])[0]
                    proj = (qs.get("project") or [None])[0]
                    q = (qs.get("q") or [None])[0]
                    self._send_json(200, {"sessions": index.list_sessions(prov, proj, q)})
                elif path.startswith("/api/sessions/"):
                    sid = unquote(path[len("/api/sessions/"):])
                    detail = index.get_session_detail(sid)
                    if not detail:
                        self._send_json(404, {"error": "Session not found"})
                    else:
                        detail_out = {k: v for k, v in detail.items() if k != "_bundle"}
                        self._send_json(200, detail_out)
                elif path == "/api/search":
                    q = (qs.get("q") or [""])[0]
                    lim = int((qs.get("limit") or ["60"])[0])
                    self._send_json(200, index.search_messages(q, lim))
                elif path == "/api/projects":
                    self._send_json(200, {"projects": index.get_projects()})
                else:
                    self._send_json(404, {"error": "Not found"})
            except Exception as exc:
                self._send_json(500, {"error": str(exc)})

        def do_POST(self) -> None:
            parsed = urlparse(self.path)
            path = parsed.path
            try:
                if path == "/api/sync":
                    if sync_fn is None:
                        self._send_json(400, {"error": "Sync handler not configured"})
                        return
                    sync_fn()
                    index.refresh(force=True)
                    ov = index.get_overview("7")
                    self._send_json(200, {"ok": True, "message": "Incremental sync finished", "vault": ov["vault"]})
                elif path == "/api/handoff":
                    body = self._read_json()
                    sid = body.get("sessionId")
                    to_prov = body.get("toProvider")
                    if not sid or not to_prov:
                        self._send_json(400, {"error": "sessionId and toProvider are required"})
                        return
                    detail = index.get_session_detail(str(sid))
                    if not detail:
                        self._send_json(404, {"error": "Session not found"})
                        return
                    res = perform_handoff(detail["_bundle"], to_prov, cwd=body.get("cwd"))
                    self._send_json(
                        200,
                        {
                            "sourceProvider": res.source_provider,
                            "targetProvider": res.target_provider,
                            "sourceSessionId": res.source_session_id,
                            "newSessionId": res.new_session_id,
                            "targetFilePath": res.target_file_path,
                            "handoffMarkdownPath": res.handoff_markdown_path,
                            "promptText": res.prompt_text,
                            "resumeCommand": res.resume_command,
                        },
                    )
                elif path == "/api/prompt":
                    body = self._read_json()
                    sid = body.get("sessionId")
                    prompt_text = str(body.get("prompt") or "").strip()
                    if not sid or not prompt_text:
                        self._send_json(400, {"error": "sessionId and prompt are required"})
                        return
                    detail = index.get_session_detail(str(sid))
                    if not detail or detail["session"]["provider"] != "claude-code":
                        self._send_json(400, {"error": "Interactive follow-up currently supports local Claude Code sessions."})
                        return
                    raw_cwd = body.get("cwd") or detail["session"].get("projectPath")
                    cwd = str(Path(raw_cwd).resolve()) if raw_cwd and Path(raw_cwd).is_dir() else str(Path.cwd())
                    proc = subprocess.run(
                        ["claude", "--resume", detail["session"]["externalId"], "-p", prompt_text],
                        cwd=cwd,
                        capture_output=True,
                        text=True,
                    )
                    if proc.returncode != 0:
                        self._send_json(500, {"error": proc.stderr.strip() or f"claude exited with code {proc.returncode}"})
                        return
                    index.refresh(force=True)
                    self._send_json(200, {"ok": True, "output": proc.stdout.strip() or proc.stderr.strip()})
                else:
                    self._send_json(404, {"error": "Not found"})
            except Exception as exc:
                self._send_json(500, {"error": str(exc)})

    server: ThreadingHTTPServer | None = None
    bound_port = port
    for candidate in range(port, port + 16):
        try:
            server = ThreadingHTTPServer(("127.0.0.1", candidate), Handler)
            bound_port = server.server_port
            break
        except OSError:
            continue
    if server is None:
        raise RuntimeError(f"Could not bind localhost port near {port}")

    if open_browser:
        webbrowser.open(f"http://127.0.0.1:{bound_port}")

    return server, bound_port, index
