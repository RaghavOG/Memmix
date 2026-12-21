from __future__ import annotations

import hashlib
import json
import sqlite3
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from .config import ensure_memmix_dirs, get_fts_db_path, get_vault_dir
from .types import SessionBundle


def _sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


_LEDGER_FIELDS = (
    "seq",
    "timestamp",
    "sessionId",
    "provider",
    "contentHash",
    "blobHash",
    "messageCount",
    "prevChainHash",
    "chainHash",
)


def _compute_chain_hash(entry: dict[str, Any]) -> str:
    payload = json.dumps(
        {
            "seq": entry["seq"],
            "timestamp": entry["timestamp"],
            "sessionId": entry["sessionId"],
            "provider": entry["provider"],
            "contentHash": entry["contentHash"],
            "blobHash": entry["blobHash"],
            "messageCount": entry["messageCount"],
            "prevChainHash": entry["prevChainHash"],
        },
        separators=(",", ":"),
    ).encode("utf-8")
    return _sha256_bytes(payload)


def load_vault_manifest() -> dict[str, Any]:
    path = get_vault_dir() / "manifest.json"
    if path.exists():
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
            if isinstance(data, dict):
                data.setdefault("version", 1)
                data.setdefault("blobCount", 0)
                data.setdefault("ledgerCount", 0)
                data.setdefault("sessionHashes", {})
                data.setdefault("sessionBlobs", {})
                return data
        except Exception:
            pass
    return {
        "version": 1,
        "blobCount": 0,
        "ledgerCount": 0,
        "sessionHashes": {},
        "sessionBlobs": {},
    }


def _save_vault_manifest(manifest: dict[str, Any]) -> None:
    ensure_memmix_dirs()
    (get_vault_dir() / "manifest.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")


def _read_ledger_tail() -> tuple[int, str]:
    ledger_path = get_vault_dir() / "ledger.jsonl"
    if not ledger_path.exists():
        return 0, "GENESIS"
    lines = [l for l in ledger_path.read_text(encoding="utf-8").splitlines() if l.strip()]
    if not lines:
        return 0, "GENESIS"
    last = json.loads(lines[-1])
    return len(lines), str(last.get("chainHash") or "GENESIS")


def archive_bundles_to_vault(bundles: list[SessionBundle]) -> dict[str, int]:
    manifest = load_vault_manifest()
    if not bundles:
        return {"archivedCount": 0, "totalSessions": len(manifest["sessionHashes"])}

    ensure_memmix_dirs()
    vault_dir = get_vault_dir()
    blobs_dir = vault_dir / "blobs"
    ledger_path = vault_dir / "ledger.jsonl"
    ledger_count, last_chain = _read_ledger_tail()

    new_lines: list[str] = []
    archived_count = 0

    for b in bundles:
        sid = b.session.id
        chash = b.session.content_hash
        if manifest["sessionHashes"].get(sid) == chash:
            continue

        payload_obj = {
            "session": b.session.to_dict(),
            "messages": [m.to_dict() for m in b.messages],
        }
        payload_bytes = json.dumps(payload_obj, ensure_ascii=False).encode("utf-8")
        blob_hash = _sha256_bytes(payload_bytes)
        blob_path = blobs_dir / f"{blob_hash}.json"
        if not blob_path.exists():
            blob_path.write_bytes(payload_bytes)
            manifest["blobCount"] += 1

        ledger_count += 1
        entry: dict[str, Any] = {
            "seq": ledger_count,
            "timestamp": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
            "sessionId": sid,
            "provider": b.session.provider,
            "sourceFile": b.session.source_file,
            "contentHash": chash,
            "blobHash": blob_hash,
            "messageCount": len(b.messages),
            "prevChainHash": last_chain,
        }
        entry["chainHash"] = _compute_chain_hash(entry)
        last_chain = entry["chainHash"]
        new_lines.append(json.dumps(entry, ensure_ascii=False))
        manifest["sessionHashes"][sid] = chash
        manifest["sessionBlobs"][sid] = blob_hash
        archived_count += 1

    if new_lines:
        with open(ledger_path, "a", encoding="utf-8") as f:
            f.write("\n".join(new_lines) + "\n")
        manifest["ledgerCount"] = ledger_count
        manifest["lastArchivedAt"] = datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")
        _save_vault_manifest(manifest)

    return {"archivedCount": archived_count, "totalSessions": len(manifest["sessionHashes"])}


def verify_vault_integrity() -> dict[str, Any]:
    ensure_memmix_dirs()
    vault_dir = get_vault_dir()
    ledger_path = vault_dir / "ledger.jsonl"
    blobs_dir = vault_dir / "blobs"
    manifest = load_vault_manifest()

    errors: list[str] = []
    checked_blobs: set[str] = set()
    ledger_entries = 0

    if ledger_path.exists():
        lines = [l for l in ledger_path.read_text(encoding="utf-8").splitlines() if l.strip()]
        expected_prev = "GENESIS"
        for idx, line in enumerate(lines, start=1):
            ledger_entries += 1
            try:
                entry = json.loads(line)
            except json.JSONDecodeError:
                errors.append(f"Corrupted JSON at ledger line {idx}")
                continue
            if not isinstance(entry, dict):
                errors.append(f"Ledger line {idx} is not a JSON object")
                continue
            missing = [k for k in _LEDGER_FIELDS if k not in entry]
            if missing:
                errors.append(f"Ledger line {idx} is missing field(s): {', '.join(missing)}")
                expected_prev = str(entry.get("chainHash") or "")
                continue
            if entry.get("prevChainHash") != expected_prev:
                errors.append(f"Chain break at ledger seq {entry.get('seq')} (line {idx})")
            if entry.get("chainHash") != _compute_chain_hash(entry):
                errors.append(f"Ledger hash mismatch at seq {entry.get('seq')}")
            expected_prev = str(entry.get("chainHash") or "")

            bhash = str(entry.get("blobHash") or "")
            if bhash not in checked_blobs:
                blob_path = blobs_dir / f"{bhash}.json"
                if not blob_path.exists():
                    errors.append(f"Missing vault blob {bhash[:12]} for session {entry.get('sessionId')}")
                else:
                    actual = _sha256_bytes(blob_path.read_bytes())
                    if actual != bhash:
                        errors.append(f"Blob checksum mismatch for {bhash[:12]} (session {entry.get('sessionId')})")
                    else:
                        checked_blobs.add(bhash)

    last_verified_at = datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")
    ok = len(errors) == 0
    manifest["lastVerifiedAt"] = last_verified_at
    manifest["lastVerifyOk"] = ok
    _save_vault_manifest(manifest)

    return {
        "ok": ok,
        "verifiedBlobs": len(checked_blobs),
        "ledgerEntries": ledger_entries,
        "errors": errors,
        "lastVerifiedAt": last_verified_at,
    }


def _safe_fts_query(query: str) -> str:
    tokens = [t.replace('"', "").strip() for t in query.strip().split() if t.replace('"', "").strip()]
    return " ".join(f'"{t}"*' for t in tokens)


class FtsSearchEngine:
    def __init__(self) -> None:
        self._conn: sqlite3.Connection | None = None

    def _ensure_conn(self) -> sqlite3.Connection | None:
        if self._conn is not None:
            return self._conn
        try:
            ensure_memmix_dirs()
            conn = sqlite3.connect(str(get_fts_db_path()), check_same_thread=False)
            conn.row_factory = sqlite3.Row
            conn.execute("PRAGMA journal_mode = WAL")
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS memmix_indexed_sessions (
                    session_id TEXT PRIMARY KEY,
                    content_hash TEXT NOT NULL
                )
                """
            )
            conn.execute(
                """
                CREATE VIRTUAL TABLE IF NOT EXISTS memmix_fts USING fts5(
                    session_id UNINDEXED,
                    external_id UNINDEXED,
                    provider UNINDEXED,
                    title,
                    project_path UNINDEXED,
                    message_id UNINDEXED,
                    role UNINDEXED,
                    created_at UNINDEXED,
                    content,
                    tokenize='unicode61'
                )
                """
            )
            conn.commit()
            self._conn = conn
            return conn
        except Exception:
            return None

    def index_bundles(self, bundles: list[SessionBundle]) -> None:
        conn = self._ensure_conn()
        if conn is None:
            return

        existing = {
            r["session_id"]: r["content_hash"]
            for r in conn.execute("SELECT session_id, content_hash FROM memmix_indexed_sessions").fetchall()
        }
        active_ids = {b.session.id for b in bundles}
        pending = [b for b in bundles if existing.get(b.session.id) != b.session.content_hash]
        stale = [sid for sid in existing if sid not in active_ids]
        if not pending and not stale:
            return

        with conn:
            for sid in stale:
                conn.execute("DELETE FROM memmix_fts WHERE session_id = ?", (sid,))
                conn.execute("DELETE FROM memmix_indexed_sessions WHERE session_id = ?", (sid,))
            for b in pending:
                s = b.session
                conn.execute("DELETE FROM memmix_fts WHERE session_id = ?", (s.id,))
                rows_to_insert: list[tuple[str, str, str, str, str, str, str, str, str]] = []
                for m in b.messages:
                    parts = [m.content or ""]
                    for tc in m.tool_calls or []:
                        parts.append(f"{tc.name} {tc.output or ''}")
                    combined = "\n".join(parts).strip()
                    if not combined:
                        continue
                    rows_to_insert.append(
                        (s.id, s.external_id, s.provider, s.title, s.project_path or "", m.id, m.role, m.created_at, combined)
                    )
                if rows_to_insert:
                    conn.executemany(
                        "INSERT INTO memmix_fts (session_id, external_id, provider, title, project_path, message_id, role, created_at, content) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
                        rows_to_insert,
                    )
                conn.execute(
                    "INSERT OR REPLACE INTO memmix_indexed_sessions (session_id, content_hash) VALUES (?, ?)",
                    (s.id, s.content_hash),
                )

    def search(self, query: str, limit: int = 60) -> dict[str, Any] | None:
        conn = self._ensure_conn()
        if conn is None:
            return None
        fts_q = _safe_fts_query(query)
        if not fts_q:
            return {"engine": "sqlite-fts5", "elapsedMs": 0.0, "matches": []}
        t0 = time.perf_counter()
        try:
            rows = conn.execute(
                """
                SELECT session_id, external_id, provider, title, project_path, message_id, role, created_at,
                       snippet(memmix_fts, 8, '', '', '...', 26) AS snip
                FROM memmix_fts
                WHERE memmix_fts MATCH ?
                ORDER BY bm25(memmix_fts)
                LIMIT ?
                """,
                (fts_q, limit),
            ).fetchall()
            matches = [
                {
                    "sessionId": r["session_id"],
                    "externalId": r["external_id"],
                    "provider": r["provider"],
                    "title": r["title"],
                    "projectPath": r["project_path"] or None,
                    "messageId": r["message_id"],
                    "role": r["role"],
                    "createdAt": r["created_at"],
                    "snippet": r["snip"] or "",
                }
                for r in rows
            ]
            return {
                "engine": "sqlite-fts5",
                "elapsedMs": round((time.perf_counter() - t0) * 1000, 2),
                "matches": matches,
            }
        except Exception:
            return None

    def close(self) -> None:
        if self._conn is not None:
            try:
                self._conn.close()
            except Exception:
                pass
            self._conn = None
