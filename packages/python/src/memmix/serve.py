from __future__ import annotations

import base64
import json
import os
import re
import socket
import subprocess
import tempfile
import threading
import time
import webbrowser
from dataclasses import asdict
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any, Callable
from urllib.parse import parse_qs, unquote, urlparse

from .config import (
    create_default_config,
    get_config_path,
    get_memmix_home,
    get_state_path,
    get_vault_dir,
    load_config,
    load_sync_state,
    save_config,
)
from .credentials import detect_credential_backend
from .handoff import build_handoff_markdown, perform_handoff
from .importers import import_web_history
from .providers import ALL_PROVIDER_IDS, detect_all_providers, get_provider_adapter
from .types import DiscoveredSessionFile, NormalizedMessage, ProviderId, SessionBundle
from .vault import FtsSearchEngine, archive_bundles_to_vault, load_vault_manifest, verify_vault_integrity

_MODEL_RATES = [
    (re.compile(r"opus", re.I), (15.0, 75.0, 1.5)),
    (re.compile(r"sonnet", re.I), (3.0, 15.0, 0.3)),
    (re.compile(r"haiku", re.I), (0.8, 4.0, 0.08)),
    (re.compile(r"gpt-5|codex", re.I), (2.5, 10.0, 0.625)),
    (re.compile(r"gpt-4o", re.I), (2.5, 10.0, 1.25)),
    (re.compile(r"o3|o4", re.I), (2.0, 8.0, 0.5)),
    (re.compile(r"gemini.*flash", re.I), (0.15, 0.6, 0.04)),
    (re.compile(r"gemini", re.I), (1.25, 10.0, 0.31)),
]

_TOOL_ERR_RE = re.compile(
    r"\b(exit code [1-9]|command failed|traceback \(most recent call last\)|err_pnpm|syntaxerror|typeerror:)\b",
    re.I,
)
_FIX_RE = re.compile(
    r"\b(fixed|resolved|root cause|switched to|migrated|upgraded|workaround|solution|because|fixed by|note:|important:)\b",
    re.I,
)
_IMAGE_EXTS = {".png", ".jpg", ".jpeg", ".webp", ".gif", ".svg"}
_MIME_BY_EXT = {
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
    ".gif": "image/gif",
    ".svg": "image/svg+xml",
    ".md": "text/markdown; charset=utf-8",
}


def estimate_cost_usd(
    model: str | None,
    input_tokens: int,
    output_tokens: int,
    cache_read_tokens: int = 0,
    custom_rates: dict[str, Any] | None = None,
) -> float:
    rate: tuple[float, float, float] | None = None
    if model and isinstance(custom_rates, dict) and model in custom_rates:
        cr = custom_rates[model]
        rate = (
            float(cr.get("inputPer1M") or 2.5),
            float(cr.get("outputPer1M") or 10.0),
            float(cr.get("cacheReadPer1M") or 0.0),
        )
    if rate is None:
        for pat, r in _MODEL_RATES:
            if model and pat.search(model):
                rate = r
                break
    if rate is None:
        rate = (2.5, 10.0, 0.5)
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
    return bool(_TOOL_ERR_RE.search(text[:600]))


def _parse_iso_ts(iso_str: str) -> float:
    try:
        s = iso_str[:-1] + "+00:00" if iso_str.endswith("Z") else iso_str
        return datetime.fromisoformat(s).timestamp() * 1000.0
    except Exception:
        return 0.0


def _pct_delta(cur: float, prev: float) -> int | None:
    if prev <= 0:
        return 100 if cur > 0 else None
    return round(((cur - prev) / prev) * 100)


def _serialize_message(m: NormalizedMessage) -> dict[str, Any]:
    return {
        "id": m.id,
        "sessionId": m.session_id,
        "sequenceIndex": m.sequence_index,
        "parentId": m.parent_id,
        "role": m.role,
        "content": m.content,
        "thinking": m.thinking,
        "model": m.model,
        "inputTokens": m.input_tokens,
        "outputTokens": m.output_tokens,
        "cacheReadTokens": m.cache_read_tokens,
        "toolCalls": [asdict(tc) for tc in (m.tool_calls or [])] or None,
        "createdAt": m.created_at,
    }


def _summarize_bundle(
    f: DiscoveredSessionFile,
    b: SessionBundle,
    custom_rates: dict[str, Any] | None = None,
) -> dict[str, Any]:
    s = b.session
    prompts = 0
    tools = 0
    failed = 0
    compactions = 0

    for m in b.messages:
        if m.role == "user" and m.content.strip():
            prompts += 1
        if m.role == "system" and m.content.startswith("[Compaction Summary]"):
            compactions += 1
        if m.tool_calls:
            for tc in m.tool_calls:
                if tc.name not in ("tool_result", "function_call_output"):
                    tools += 1
                if _is_tool_failure(tc.output, tc.status):
                    failed += 1
        elif m.role == "tool" and _is_tool_failure(m.content, None):
            failed += 1

    last_role = b.messages[-1].role if b.messages else "assistant"
    start_ms = _parse_iso_ts(s.started_at)
    end_ms = _parse_iso_ts(s.last_message_at)
    elapsed_sec = round((end_ms - start_ms) / 1000.0) if start_ms > 0 and end_ms >= start_ms else 0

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
        "messageCount": len(b.messages),
        "userPromptCount": prompts,
        "toolCallCount": tools,
        "failedToolCount": failed,
        "compactionCount": compactions,
        "totalInputTokens": s.total_input_tokens,
        "totalOutputTokens": s.total_output_tokens,
        "totalCacheReadTokens": s.total_cache_read_tokens,
        "estimatedCostUsd": estimate_cost_usd(
            s.model_primary,
            s.total_input_tokens,
            s.total_output_tokens,
            s.total_cache_read_tokens,
            custom_rates,
        ),
        "startedAt": s.started_at,
        "lastMessageAt": s.last_message_at,
        "lastRole": last_role,
        "elapsedSec": elapsed_sec,
        "mtimeMs": f.mtime_ms,
        "filePath": f.file_path,
        "artifactCount": len(s.artifacts or []),
    }


def _build_search_blob(summary: dict[str, Any], messages: list[NormalizedMessage]) -> str:
    chunks = [
        summary.get("title") or "",
        summary.get("projectPath") or "",
        summary.get("gitBranch") or "",
        summary.get("modelPrimary") or "",
        summary.get("provider") or "",
        summary.get("externalId") or "",
    ]
    for m in messages:
        if m.content:
            chunks.append(m.content)
        for tc in m.tool_calls or []:
            chunks.append(tc.name)
            if tc.output:
                chunks.append(tc.output[:1024])
    return "\n".join(chunks).lower()


class LocalSessionIndex:
    def __init__(self) -> None:
        self._cache: dict[str, dict[str, Any]] = {}
        self._fts = FtsSearchEngine()
        self._last_refresh_s = 0.0
        self._fts_engine = "sqlite-fts5"

    def close(self) -> None:
        self._fts.close()

    def refresh(self, force: bool = False) -> None:
        now = time.time()
        if not force and (now - self._last_refresh_s) < 2.5 and self._cache:
            return

        config = load_config()
        raw_host = socket.gethostname().lower()
        device_id = (config or {}).get("deviceId") or re.sub(r"[^a-z0-9-_]", "-", raw_host) or "local-device"
        redact = (config or {}).get("redactSecrets", True)
        custom_rates = (config or {}).get("modelRates")
        active_paths: set[str] = set()
        changed_bundles: list[SessionBundle] = []

        for pid in ALL_PROVIDER_IDS:
            if config and (config.get("providers", {}).get(pid, {}) or {}).get("enabled") is False:
                continue
            adapter = get_provider_adapter(pid, config)
            files = adapter.discover()
            label = ((config or {}).get("providers", {}).get(pid, {}) or {}).get("accountLabel", "default")
            for f in files:
                active_paths.add(f.file_path)
                prev = self._cache.get(f.file_path)
                if prev and prev["mtimeMs"] == f.mtime_ms and prev["size"] == f.size:
                    continue
                try:
                    bundle = adapter.parse(f, device_id, label, redact)
                except Exception:
                    bundle = None
                if not bundle:
                    continue
                summary = _summarize_bundle(f, bundle, custom_rates)
                self._cache[f.file_path] = {
                    "file": f,
                    "mtimeMs": f.mtime_ms,
                    "size": f.size,
                    "bundle": bundle,
                    "summary": summary,
                    "searchBlob": _build_search_blob(summary, bundle.messages),
                }
                changed_bundles.append(bundle)

        for k in list(self._cache.keys()):
            if k not in active_paths:
                del self._cache[k]

        if changed_bundles:
            try:
                archive_bundles_to_vault(changed_bundles)
            except Exception:
                pass

        try:
            self._fts.index_bundles([e["bundle"] for e in self._cache.values()])
            self._fts_engine = "sqlite-fts5"
        except Exception:
            self._fts_engine = "memory"

        self._last_refresh_s = now

    def _sorted_entries(self) -> list[dict[str, Any]]:
        return sorted(
            self._cache.values(),
            key=lambda e: _parse_iso_ts(e["summary"]["lastMessageAt"]),
            reverse=True,
        )

    def get_watch_roots(self) -> list[str]:
        config = load_config()
        return [get_provider_adapter(pid, config).get_base_dir() for pid in ALL_PROVIDER_IDS]

    def is_allowed_artifact_path(self, target_path: str) -> bool:
        try:
            resolved = Path(target_path).resolve()
        except Exception:
            return False
        roots = [get_memmix_home().resolve()] + [Path(r).resolve() for r in self.get_watch_roots()]
        for root in roots:
            try:
                resolved.relative_to(root)
                return True
            except ValueError:
                continue
        return False

    def list_sessions(
        self, provider: str | None = None, project: str | None = None, q: str | None = None
    ) -> list[dict[str, Any]]:
        self.refresh()
        needle = (q or "").strip().lower()
        out: list[dict[str, Any]] = []
        for e in self._sorted_entries():
            s = e["summary"]
            if provider and provider != "all" and s["provider"] != provider:
                continue
            if project and (s.get("projectPath") or "Global / Workspace Unassigned") != project:
                continue
            if needle and needle not in e["searchBlob"]:
                continue
            out.append(s)
        return out

    def get_session_detail(self, sid: str) -> dict[str, Any] | None:
        self.refresh()
        for e in self._sorted_entries():
            s = e["summary"]
            if s["id"] == sid or s["externalId"] == sid:
                b: SessionBundle = e["bundle"]
                handoff_md = build_handoff_markdown(b.session, b.messages, 80)
                return {
                    "session": {
                        "id": b.session.id,
                        "externalId": b.session.external_id,
                        "provider": b.session.provider,
                        "deviceId": b.session.device_id,
                        "accountLabel": b.session.account_label,
                        "title": b.session.title,
                        "projectPath": b.session.project_path,
                        "gitBranch": b.session.git_branch,
                        "modelPrimary": b.session.model_primary,
                        "messageCount": len(b.messages),
                        "totalInputTokens": b.session.total_input_tokens,
                        "totalOutputTokens": b.session.total_output_tokens,
                        "totalCacheReadTokens": b.session.total_cache_read_tokens,
                        "startedAt": b.session.started_at,
                        "lastMessageAt": b.session.last_message_at,
                        "sourceFile": b.session.source_file,
                        "contentHash": b.session.content_hash,
                    },
                    "messages": [_serialize_message(m) for m in b.messages],
                    "summary": s,
                    "handoffMarkdown": handoff_md,
                    "_bundle": b,
                }
        return None

    def search_messages(self, query: str, limit: int = 60) -> dict[str, Any]:
        self.refresh()
        entries = self._sorted_entries()
        total_msgs = sum(len(e["bundle"].messages) for e in entries)
        q = query.strip().lower()
        if not q:
            return {
                "query": query,
                "engine": self._fts_engine,
                "totalSessionsSearched": len(entries),
                "totalMessagesSearched": total_msgs,
                "elapsedMs": 0.0,
                "matches": [],
            }

        fts_res = self._fts.search(query, limit)
        if fts_res and fts_res.get("matches"):
            return {
                "query": query,
                "engine": fts_res["engine"],
                "totalSessionsSearched": len(entries),
                "totalMessagesSearched": total_msgs,
                "elapsedMs": fts_res["elapsedMs"],
                "matches": fts_res["matches"],
            }

        t0 = time.perf_counter()
        matches: list[dict[str, Any]] = []
        for e in entries:
            if q not in e["searchBlob"]:
                continue
            s = e["summary"]
            for m in e["bundle"].messages:
                text = m.content or ""
                idx = text.lower().find(q)
                if idx != -1:
                    start = max(0, idx - 70)
                    end = min(len(text), idx + len(q) + 130)
                    snip = f"{'...' if start > 0 else ''}{text[start:end]}{'...' if end < len(text) else ''}"
                    matches.append({
                        "sessionId": s["id"],
                        "externalId": s["externalId"],
                        "provider": s["provider"],
                        "title": s["title"],
                        "projectPath": s.get("projectPath"),
                        "messageId": m.id,
                        "role": m.role,
                        "createdAt": m.created_at,
                        "snippet": snip,
                    })
                    if len(matches) >= limit:
                        break
            if len(matches) >= limit:
                break

        return {
            "query": query,
            "engine": fts_res["engine"] if fts_res else "memory",
            "totalSessionsSearched": len(entries),
            "totalMessagesSearched": total_msgs,
            "elapsedMs": round((time.perf_counter() - t0) * 1000, 2),
            "matches": matches,
        }

    def get_projects(self) -> list[dict[str, Any]]:
        self.refresh()
        projs: dict[str, dict[str, Any]] = {}
        for e in self._sorted_entries():
            s = e["summary"]
            key = s.get("projectPath") or "Global / Workspace Unassigned"
            parts = [p for p in re.split(r"[\\/]", key) if p]
            name = parts[-1] if parts else key
            if key not in projs:
                projs[key] = {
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
                cur = projs[key]
                cur["sessionCount"] += 1
                cur["messageCount"] += s["messageCount"]
                cur["totalTokens"] += s["totalInputTokens"] + s["totalOutputTokens"]
                cur["estimatedCostUsd"] = round(cur["estimatedCostUsd"] + s["estimatedCostUsd"], 4)
                if s["provider"] not in cur["providers"]:
                    cur["providers"].append(s["provider"])
        return list(projs.values())

    def get_facts(self, limit: int = 120) -> list[dict[str, Any]]:
        self.refresh()
        facts: list[dict[str, Any]] = []
        seen: set[str] = set()
        for e in self._sorted_entries():
            s = e["summary"]
            for m in e["bundle"].messages:
                if m.role == "system" and m.content.startswith("[Compaction Summary]"):
                    clean = re.sub(r"^\[Compaction Summary\]\s*", "", m.content, flags=re.I).strip()
                    for ln in [l for l in clean.splitlines() if len(l.strip()) > 18][:4]:
                        txt = re.sub(r"^[-*#>\s]+", "", ln).strip()
                        key = txt[:100].lower()
                        if len(txt) < 18 or key in seen:
                            continue
                        seen.add(key)
                        facts.append({
                            "id": f"{s['id']}:comp:{len(facts)}",
                            "kind": "compaction",
                            "text": txt[:260],
                            "provider": s["provider"],
                            "sessionId": s["id"],
                            "sessionTitle": s["title"],
                            "projectPath": s.get("projectPath"),
                            "createdAt": m.created_at,
                        })
                elif m.role == "assistant" and m.content:
                    for ln in m.content.splitlines():
                        txt = re.sub(r"^[-*>\s]+", "", ln).strip()
                        if len(txt) < 24 or len(txt) > 280 or not _FIX_RE.search(txt):
                            continue
                        key = txt[:100].lower()
                        if key in seen:
                            continue
                        seen.add(key)
                        facts.append({
                            "id": f"{s['id']}:fix:{len(facts)}",
                            "kind": "fix",
                            "text": txt,
                            "provider": s["provider"],
                            "sessionId": s["id"],
                            "sessionTitle": s["title"],
                            "projectPath": s.get("projectPath"),
                            "createdAt": m.created_at,
                        })
                        if len(facts) >= limit:
                            return facts

                for tc in m.tool_calls or []:
                    if not re.search(r"bash|run_command|shell|exec", tc.name or "", re.I):
                        continue
                    inp = tc.input
                    cmd = ""
                    if isinstance(inp, str):
                        cmd = inp
                    elif isinstance(inp, dict):
                        cmd = str(inp.get("command") or inp.get("CommandLine") or inp.get("cmd") or "")
                    cmd = cmd.strip()
                    if len(cmd) < 6 or _is_tool_failure(tc.output, tc.status):
                        continue
                    key = f"cmd:{cmd[:90].lower()}"
                    if key in seen:
                        continue
                    seen.add(key)
                    facts.append({
                        "id": f"{s['id']}:cmd:{len(facts)}",
                        "kind": "command",
                        "text": cmd[:220],
                        "provider": s["provider"],
                        "sessionId": s["id"],
                        "sessionTitle": s["title"],
                        "projectPath": s.get("projectPath"),
                        "createdAt": m.created_at,
                    })
                    if len(facts) >= limit:
                        return facts
            if len(facts) >= limit:
                break
        return facts

    def get_gallery(self, limit: int = 80) -> list[dict[str, Any]]:
        self.refresh()
        items: list[dict[str, Any]] = []
        seen: set[str] = set()
        for e in self._sorted_entries():
            s = e["summary"]
            art_dir = e["file"].artifacts_dir
            if art_dir and Path(art_dir).is_dir():
                for p in Path(art_dir).iterdir():
                    if not p.is_file() or str(p) in seen:
                        continue
                    if p.suffix.lower() in _IMAGE_EXTS:
                        seen.add(str(p))
                        items.append({
                            "id": f"img:{s['id']}:{p.name}",
                            "sessionId": s["id"],
                            "provider": s["provider"],
                            "sessionTitle": s["title"],
                            "filename": p.name,
                            "kind": "image",
                            "filePath": str(p),
                            "createdAt": s["lastMessageAt"],
                        })
            for art in e["bundle"].session.artifacts or []:
                items.append({
                    "id": f"md:{s['id']}:{art.filename}",
                    "sessionId": s["id"],
                    "provider": s["provider"],
                    "sessionTitle": s["title"],
                    "filename": art.filename,
                    "kind": "markdown",
                    "previewText": art.content[:500],
                    "createdAt": art.updated_at or s["lastMessageAt"],
                })
            if len(items) >= limit:
                break
        return items[:limit]

    def get_overview(self, range_str: str = "7") -> dict[str, Any]:
        self.refresh()
        config = load_config()
        state = load_sync_state()
        detected = [d.to_dict() for d in detect_all_providers(config)]
        vault_manifest = load_vault_manifest()

        entries = self._sorted_entries()
        now_ms = time.time() * 1000.0
        window_ms = (36500 if range_str == "all" else int(range_str)) * 86_400_000.0
        cutoff_ms = now_ms - window_ms
        prev_cutoff_ms = cutoff_ms - window_ms

        in_range = [e for e in entries if _parse_iso_ts(e["summary"]["lastMessageAt"]) >= cutoff_ms]
        in_prev = (
            []
            if range_str == "all"
            else [
                e
                for e in entries
                if prev_cutoff_ms <= _parse_iso_ts(e["summary"]["lastMessageAt"]) < cutoff_ms
            ]
        )

        def sum_win(lst: list[dict[str, Any]]) -> dict[str, Any]:
            turns = tin = tout = tcache = tools = failed = comp = 0
            cost = 0.0
            for e in lst:
                s = e["summary"]
                turns += s["userPromptCount"]
                tin += s["totalInputTokens"]
                tout += s["totalOutputTokens"]
                tcache += s["totalCacheReadTokens"]
                cost += s["estimatedCostUsd"]
                tools += s["toolCallCount"]
                failed += s["failedToolCount"]
                comp += s["compactionCount"]
            return {
                "sessions": len(lst),
                "turns": turns,
                "in": tin,
                "out": tout,
                "totalTokens": tin + tout,
                "cache": tcache,
                "cost": round(cost, 2),
                "tools": tools,
                "failed": failed,
                "comp": comp,
            }

        cur = sum_win(in_range)
        prev = sum_win(in_prev)

        model_agg: dict[str, dict[str, Any]] = {}
        prov_agg: dict[str, dict[str, Any]] = {}
        proj_agg: dict[str, dict[str, Any]] = {}
        tool_agg: dict[str, dict[str, Any]] = {}
        day_buckets: dict[str, dict[str, Any]] = {}
        hour_buckets = [{"hour": h, "messages": 0} for h in range(24)]

        for e in in_range:
            s = e["summary"]
            mkey = s.get("modelPrimary") or "unknown-model"
            mi = model_agg.setdefault(mkey, {"model": mkey, "sessions": 0, "tokens": 0, "costUsd": 0.0})
            mi["sessions"] += 1
            mi["tokens"] += s["totalInputTokens"] + s["totalOutputTokens"]
            mi["costUsd"] = round(mi["costUsd"] + s["estimatedCostUsd"], 4)

            pkey = s["provider"]
            pi = prov_agg.setdefault(pkey, {"provider": pkey, "sessions": 0, "tokens": 0, "costUsd": 0.0})
            pi["sessions"] += 1
            pi["tokens"] += s["totalInputTokens"] + s["totalOutputTokens"]
            pi["costUsd"] = round(pi["costUsd"] + s["estimatedCostUsd"], 4)

            pr_key = s.get("projectPath") or "Global / Workspace Unassigned"
            parts = [p for p in re.split(r"[\\/]", pr_key) if p]
            pr_name = parts[-1] if parts else pr_key
            pri = proj_agg.setdefault(
                pr_key,
                {"name": pr_name, "projectPath": pr_key, "sessions": 0, "messages": 0, "tokens": 0, "costUsd": 0.0},
            )
            pri["sessions"] += 1
            pri["messages"] += s["messageCount"]
            pri["tokens"] += s["totalInputTokens"] + s["totalOutputTokens"]
            pri["costUsd"] = round(pri["costUsd"] + s["estimatedCostUsd"], 4)

            dkey = s["lastMessageAt"][:10]
            di = day_buckets.setdefault(dkey, {"day": dkey, "sessions": 0, "tokens": 0, "messages": 0})
            di["sessions"] += 1
            di["tokens"] += s["totalInputTokens"] + s["totalOutputTokens"]
            di["messages"] += s["messageCount"]

            for msg in e["bundle"].messages:
                ts_ms = _parse_iso_ts(msg.created_at)
                if ts_ms and (now_ms - ts_ms) <= 86_400_000.0:
                    hr = datetime.fromtimestamp(ts_ms / 1000.0).hour
                    hour_buckets[hr]["messages"] += 1
                for tc in msg.tool_calls or []:
                    if tc.name in ("tool_result", "function_call_output"):
                        continue
                    ti = tool_agg.setdefault(tc.name, {"name": tc.name, "count": 0, "failures": 0})
                    ti["count"] += 1
                    if _is_tool_failure(tc.output, tc.status):
                        ti["failures"] += 1

        live_now = []
        for e in entries:
            if (now_ms - e["mtimeMs"]) <= 1_800_000.0:
                s = e["summary"]
                recent = (now_ms - e["mtimeMs"]) <= 300_000.0
                status = "waiting for you" if s.get("lastRole") == "assistant" else ("running" if recent else "recent")
                live_now.append({**s, "isLive": recent, "status": status})
                if len(live_now) >= 3:
                    break
        if not live_now:
            live_now = [
                {
                    **e["summary"],
                    "isLive": False,
                    "status": "waiting for you" if e["summary"].get("lastRole") == "assistant" else "recent",
                }
                for e in entries[:3]
            ]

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
                "title": "Remote sync storage not configured yet",
                "detail": "Run memmix-py init to enable multi-laptop GitHub / MongoDB / PostgreSQL sync.",
                "actionView": "vault",
            })
        elif not state.get("lastSyncAt") or (now_ms - _parse_iso_ts(state["lastSyncAt"])) > 86_400_000.0:
            attention.append({
                "severity": "info",
                "title": "Pending local chats ready to sync",
                "detail": "Click Sync Now in Vault to back up your recent sessions.",
                "actionView": "vault",
            })

        last_ver_ms = _parse_iso_ts(vault_manifest.get("lastVerifiedAt") or "")
        if vault_manifest.get("blobCount", 0) > 0 and (
            not last_ver_ms or (now_ms - last_ver_ms) > 7 * 86_400_000.0 or vault_manifest.get("lastVerifyOk") is False
        ):
            attention.append({
                "severity": "warn" if vault_manifest.get("lastVerifyOk") is False else "info",
                "title": (
                    "Local vault integrity check reported errors"
                    if vault_manifest.get("lastVerifyOk") is False
                    else "Local vault has not been verified recently"
                ),
                "detail": "Open Vault & Sync and click Verify Integrity to check all SHA-256 blobs.",
                "actionView": "vault",
            })

        if cur["failed"] > 0:
            attention.append({
                "severity": "warn",
                "title": f"{cur['failed']} failed tool calls in selected window",
                "detail": "Inspect tool outputs inside Sessions to review errors.",
                "actionView": "sessions",
            })

        for dp in detected:
            if not dp["detected"] and dp["provider"] not in ("chatgpt", "claude-web"):
                attention.append({
                    "severity": "info",
                    "title": f"{dp['displayName']} folder not found",
                    "detail": f"Looked in {dp['baseDir']}",
                    "actionView": "settings",
                })

        raw_host = socket.gethostname().lower()
        return {
            "range": range_str,
            "deviceId": (config or {}).get("deviceId") or re.sub(r"[^a-z0-9-_]", "-", raw_host),
            "liveNow": live_now,
            "stats": {
                "sessions": cur["sessions"],
                "totalArchiveSessions": len(entries),
                "userTurns": cur["turns"],
                "totalTokens": cur["totalTokens"],
                "inputTokens": cur["in"],
                "outputTokens": cur["out"],
                "cacheReadTokens": cur["cache"],
                "estimatedCostUsd": cur["cost"],
                "toolCalls": cur["tools"],
                "failedTools": cur["failed"],
                "compactions": cur["comp"],
                "deltas": None
                if range_str == "all"
                else {
                    "sessions": _pct_delta(cur["sessions"], prev["sessions"]),
                    "userTurns": _pct_delta(cur["turns"], prev["turns"]),
                    "totalTokens": _pct_delta(cur["totalTokens"], prev["totalTokens"]),
                    "estimatedCostUsd": _pct_delta(cur["cost"], prev["cost"]),
                    "toolCalls": _pct_delta(cur["tools"], prev["tools"]),
                    "failedTools": _pct_delta(cur["failed"], prev["failed"]),
                },
            },
            "continueList": continue_list,
            "spendByModel": sorted(model_agg.values(), key=lambda x: x["costUsd"], reverse=True)[:8],
            "spendByProvider": sorted(prov_agg.values(), key=lambda x: x["costUsd"], reverse=True),
            "spendByProject": sorted(proj_agg.values(), key=lambda x: x["costUsd"], reverse=True)[:8],
            "mostActiveProjects": sorted(proj_agg.values(), key=lambda x: x["messages"], reverse=True)[:6],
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
                "vaultDir": str(get_vault_dir()),
                "blobCount": vault_manifest.get("blobCount", 0),
                "ledgerCount": vault_manifest.get("ledgerCount", 0),
                "lastVerifiedAt": vault_manifest.get("lastVerifiedAt"),
                "lastVerifyOk": vault_manifest.get("lastVerifyOk"),
                "ftsEngine": self._fts_engine,
                "config": config,
            },
        }

    def get_editable_config(self) -> dict[str, Any]:
        return load_config() or create_default_config()

    def save_editable_config(self, patch: dict[str, Any]) -> dict[str, Any]:
        base = load_config() or create_default_config()
        if isinstance(patch.get("deviceId"), str) and patch["deviceId"].strip():
            base["deviceId"] = patch["deviceId"].strip()
        if isinstance(patch.get("redactSecrets"), bool):
            base["redactSecrets"] = patch["redactSecrets"]
        if patch.get("theme") in ("dark", "light"):
            base["theme"] = patch["theme"]
        if isinstance(patch.get("providers"), dict):
            base.setdefault("providers", {}).update(patch["providers"])
        save_config(base)
        self.refresh(force=True)
        return base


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
    sse_queues: list[threading.Event] = []
    sse_lock = threading.Lock()

    def _notify_sse() -> None:
        with sse_lock:
            for ev in sse_queues:
                ev.set()

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, format: str, *args: Any) -> None:
            return

        def _send_json(self, status: int, data: Any) -> None:
            body = json.dumps(data, ensure_ascii=False).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Cache-Control", "no-store")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def _read_json(self) -> dict[str, Any]:
            length = int(self.headers.get("Content-Length") or "0")
            raw = self.rfile.read(length).decode("utf-8") if length > 0 else ""
            return json.loads(raw) if raw.strip() else {}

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
                elif path == "/api/events":
                    self.send_response(200)
                    self.send_header("Content-Type", "text/event-stream; charset=utf-8")
                    self.send_header("Cache-Control", "no-cache")
                    self.send_header("Connection", "keep-alive")
                    self.end_headers()
                    self.wfile.write(f"event: connected\ndata: {json.dumps({'ok': True})}\n\n".encode("utf-8"))
                    self.wfile.flush()
                    ev = threading.Event()
                    with sse_lock:
                        sse_queues.append(ev)
                    try:
                        while True:
                            triggered = ev.wait(timeout=15.0)
                            if triggered:
                                ev.clear()
                                self.wfile.write(f"event: update\ndata: {json.dumps({'ts': int(time.time() * 1000)})}\n\n".encode("utf-8"))
                            else:
                                self.wfile.write(b": ping\n\n")
                            self.wfile.flush()
                    except Exception:
                        pass
                    finally:
                        with sse_lock:
                            if ev in sse_queues:
                                sse_queues.remove(ev)
                elif path == "/api/health":
                    self._send_json(200, {"ok": True, "mode": "local"})
                elif path == "/api/overview":
                    rng = (qs.get("range") or ["7"])[0]
                    self._send_json(200, index.get_overview(rng))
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
                elif path == "/api/facts":
                    self._send_json(200, {"facts": index.get_facts()})
                elif path == "/api/gallery":
                    self._send_json(200, {"items": index.get_gallery()})
                elif path == "/api/artifact":
                    target = (qs.get("path") or [""])[0]
                    if not target or not index.is_allowed_artifact_path(target):
                        self._send_json(403, {"error": "Artifact path not allowed"})
                        return
                    p = Path(target).resolve()
                    data = p.read_bytes()
                    self.send_response(200)
                    self.send_header("Content-Type", _MIME_BY_EXT.get(p.suffix.lower(), "application/octet-stream"))
                    self.send_header("Content-Length", str(len(data)))
                    self.end_headers()
                    self.wfile.write(data)
                elif path == "/api/config":
                    self._send_json(200, {"config": index.get_editable_config()})
                else:
                    self._send_json(404, {"error": "Not found"})
            except Exception as exc:
                self._send_json(500, {"error": str(exc)})

        def do_POST(self) -> None:
            parsed = urlparse(self.path)
            path = parsed.path
            try:
                if path == "/api/config":
                    body = self._read_json()
                    saved = index.save_editable_config(body)
                    _notify_sse()
                    self._send_json(200, {"ok": True, "config": saved})
                elif path == "/api/vault/verify":
                    res = verify_vault_integrity()
                    _notify_sse()
                    self._send_json(200, res)
                elif path == "/api/import":
                    body = self._read_json()
                    src = str(body.get("source") or "").lower()
                    if src not in ("chatgpt", "claude", "claude-web"):
                        self._send_json(400, {"error": "source must be chatgpt or claude-web"})
                        return
                    norm_src = "chatgpt" if src == "chatgpt" else "claude-web"
                    tmp_zip: Path | None = None
                    try:
                        if body.get("base64Zip"):
                            fd, tmp_name = tempfile.mkstemp(suffix=".zip")
                            os.close(fd)
                            tmp_zip = Path(tmp_name)
                            tmp_zip.write_bytes(base64.b64decode(body["base64Zip"]))
                            imp = import_web_history(norm_src, file_path=tmp_zip)
                        elif body.get("rawJson"):
                            imp = import_web_history(norm_src, raw_json=str(body["rawJson"]))
                        else:
                            self._send_json(400, {"error": "Provide rawJson or base64Zip"})
                            return
                        index.refresh(force=True)
                        _notify_sse()
                        self._send_json(200, {"ok": True, **imp})
                    finally:
                        if tmp_zip and tmp_zip.exists():
                            tmp_zip.unlink(missing_ok=True)
                elif path == "/api/sync":
                    if sync_fn is None:
                        self._send_json(400, {"error": "Sync handler not configured"})
                        return
                    sync_fn()
                    index.refresh(force=True)
                    _notify_sse()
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
                    index.refresh(force=True)
                    _notify_sse()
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
                elif path == "/api/sessions/new":
                    body = self._read_json()
                    prompt_text = str(body.get("prompt") or "").strip()
                    if not prompt_text:
                        self._send_json(400, {"error": "prompt is required"})
                        return
                    raw_cwd = body.get("cwd")
                    cwd = str(Path(raw_cwd).resolve()) if raw_cwd and Path(raw_cwd).is_dir() else str(Path.cwd())
                    prov = str(body.get("provider") or "claude-code").lower()
                    cmd = ["codex", "exec", prompt_text] if prov == "codex" else ["claude", "-p", prompt_text]
                    proc = subprocess.run(cmd, cwd=cwd, capture_output=True, text=True)
                    if proc.returncode != 0:
                        self._send_json(500, {"error": proc.stderr.strip() or f"{cmd[0]} exited with code {proc.returncode}"})
                        return
                    index.refresh(force=True)
                    _notify_sse()
                    self._send_json(200, {"ok": True, "output": proc.stdout.strip() or proc.stderr.strip()})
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
                    _notify_sse()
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
