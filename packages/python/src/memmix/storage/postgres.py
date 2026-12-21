from __future__ import annotations

import json
import re
import ssl
from urllib.parse import parse_qs, unquote, urlparse

from ..types import NormalizedMessage, NormalizedSession


_LOCAL_HOSTS = {"localhost", "127.0.0.1", "::1"}


def resolve_ssl_context(uri: str) -> ssl.SSLContext | None:
    """TLS by default; off for sslmode=disable or when the host is local / a unix socket."""
    parsed = urlparse(uri)
    qs = parse_qs(parsed.query)
    ssl_mode = (qs.get("sslmode") or [""])[0].lower()
    if ssl_mode == "disable":
        return None
    if ssl_mode in ("require", "verify-ca", "verify-full"):
        return ssl.create_default_context()
    host = (qs.get("host") or [""])[0] or (parsed.hostname or "")
    if not host or host.startswith("/") or host.lower() in _LOCAL_HOSTS:
        return None
    return ssl.create_default_context()


class PostgresStorageAdapter:
    name = "postgres"

    def __init__(self, uri: str, schema: str = "public") -> None:
        self.uri = uri
        self.schema = re.sub(r"[^a-z0-9_]", "", schema or "public", flags=re.IGNORECASE)
        self._conn = None

    def connect(self) -> None:
        import pg8000.dbapi

        parsed = urlparse(self.uri)
        qs = parse_qs(parsed.query)
        ssl_ctx = resolve_ssl_context(self.uri)
        port = parsed.port or 5432
        socket_dir = (qs.get("host") or [""])[0]
        conn_kwargs: dict = {
            "user": unquote(parsed.username or "postgres"),
            "password": unquote(parsed.password or ""),
            "port": port,
            "database": (parsed.path or "/postgres").lstrip("/") or "postgres",
            "ssl_context": ssl_ctx,
            "timeout": 10,
        }
        if socket_dir.startswith("/"):
            conn_kwargs["unix_sock"] = f"{socket_dir.rstrip('/')}/.s.PGSQL.{port}"
        else:
            conn_kwargs["host"] = parsed.hostname or "localhost"
        self._conn = pg8000.dbapi.connect(**conn_kwargs)
        cur = self._conn.cursor()
        try:
            for stmt in [
                f"""
                CREATE TABLE IF NOT EXISTS "{self.schema}".memmix_sessions (
                  id TEXT PRIMARY KEY,
                  external_id TEXT NOT NULL,
                  provider TEXT NOT NULL,
                  device_id TEXT NOT NULL,
                  account_label TEXT NOT NULL,
                  title TEXT NOT NULL,
                  project_path TEXT,
                  git_branch TEXT,
                  model_primary TEXT,
                  message_count INTEGER NOT NULL DEFAULT 0,
                  total_input_tokens INTEGER NOT NULL DEFAULT 0,
                  total_output_tokens INTEGER NOT NULL DEFAULT 0,
                  total_cache_read_tokens INTEGER NOT NULL DEFAULT 0,
                  started_at TIMESTAMPTZ NOT NULL,
                  last_message_at TIMESTAMPTZ NOT NULL,
                  source_file TEXT NOT NULL,
                  content_hash TEXT NOT NULL,
                  artifacts JSONB,
                  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
                )
                """,
                f"""
                CREATE TABLE IF NOT EXISTS "{self.schema}".memmix_messages (
                  id TEXT PRIMARY KEY,
                  session_id TEXT NOT NULL REFERENCES "{self.schema}".memmix_sessions(id) ON DELETE CASCADE,
                  sequence_index INTEGER NOT NULL,
                  parent_id TEXT,
                  role TEXT NOT NULL,
                  content TEXT NOT NULL,
                  thinking TEXT,
                  model TEXT,
                  input_tokens INTEGER,
                  output_tokens INTEGER,
                  cache_read_tokens INTEGER,
                  tool_calls JSONB,
                  created_at TIMESTAMPTZ NOT NULL,
                  UNIQUE (session_id, sequence_index)
                )
                """,
                f"""
                CREATE INDEX IF NOT EXISTS idx_memmix_sessions_provider_last
                  ON "{self.schema}".memmix_sessions (provider, device_id, last_message_at DESC)
                """,
            ]:
                cur.execute(stmt)
            self._conn.commit()
        finally:
            cur.close()

    def upsert_session(self, session: NormalizedSession) -> None:
        assert self._conn is not None
        cur = self._conn.cursor()
        try:
            cur.execute(
                f"""
                INSERT INTO "{self.schema}".memmix_sessions (
                  id, external_id, provider, device_id, account_label, title, project_path, git_branch,
                  model_primary, message_count, total_input_tokens, total_output_tokens, total_cache_read_tokens,
                  started_at, last_message_at, source_file, content_hash, artifacts, updated_at
                ) VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s::jsonb,NOW())
                ON CONFLICT (id) DO UPDATE SET
                  account_label = EXCLUDED.account_label,
                  title = EXCLUDED.title,
                  project_path = EXCLUDED.project_path,
                  git_branch = EXCLUDED.git_branch,
                  model_primary = EXCLUDED.model_primary,
                  message_count = EXCLUDED.message_count,
                  total_input_tokens = EXCLUDED.total_input_tokens,
                  total_output_tokens = EXCLUDED.total_output_tokens,
                  total_cache_read_tokens = EXCLUDED.total_cache_read_tokens,
                  last_message_at = EXCLUDED.last_message_at,
                  content_hash = EXCLUDED.content_hash,
                  artifacts = EXCLUDED.artifacts,
                  updated_at = NOW()
                """,
                (
                    session.id,
                    session.external_id,
                    session.provider,
                    session.device_id,
                    session.account_label,
                    session.title,
                    session.project_path,
                    session.git_branch,
                    session.model_primary,
                    session.message_count,
                    session.total_input_tokens,
                    session.total_output_tokens,
                    session.total_cache_read_tokens,
                    session.started_at,
                    session.last_message_at,
                    session.source_file,
                    session.content_hash,
                    json.dumps([a.to_dict() for a in session.artifacts]) if session.artifacts else None,
                ),
            )
            self._conn.commit()
        except Exception:
            self._rollback()
            raise
        finally:
            cur.close()

    def _rollback(self) -> None:
        if self._conn is None:
            return
        try:
            self._conn.rollback()
        except Exception:
            pass

    def upsert_messages(self, session_id: str, messages: list[NormalizedMessage]) -> None:
        """Replace a session's messages in one transaction.

        Deleting first makes the write safe against both ``id`` and ``(session_id, sequence_index)``
        conflicts with existing schemas; ON CONFLICT (id) covers ids shared with another session.
        """
        assert self._conn is not None
        cur = self._conn.cursor()
        try:
            cur.execute(f'DELETE FROM "{self.schema}".memmix_messages WHERE session_id = %s', (session_id,))
            for m in messages:
                cur.execute(
                    f"""
                    INSERT INTO "{self.schema}".memmix_messages (
                      id, session_id, sequence_index, parent_id, role, content, thinking, model,
                      input_tokens, output_tokens, cache_read_tokens, tool_calls, created_at
                    ) VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s::jsonb,%s)
                    ON CONFLICT (id) DO UPDATE SET
                      session_id = EXCLUDED.session_id,
                      sequence_index = EXCLUDED.sequence_index,
                      parent_id = EXCLUDED.parent_id,
                      role = EXCLUDED.role,
                      content = EXCLUDED.content,
                      thinking = EXCLUDED.thinking,
                      model = EXCLUDED.model,
                      input_tokens = EXCLUDED.input_tokens,
                      output_tokens = EXCLUDED.output_tokens,
                      cache_read_tokens = EXCLUDED.cache_read_tokens,
                      tool_calls = EXCLUDED.tool_calls,
                      created_at = EXCLUDED.created_at
                    """,
                    (
                        m.id,
                        session_id,
                        m.sequence_index,
                        m.parent_id,
                        m.role,
                        m.content,
                        m.thinking,
                        m.model,
                        m.input_tokens,
                        m.output_tokens,
                        m.cache_read_tokens,
                        json.dumps([tc.to_dict() for tc in m.tool_calls]) if m.tool_calls else None,
                        m.created_at,
                    ),
                )
            self._conn.commit()
        except Exception:
            self._rollback()
            raise
        finally:
            cur.close()

    def close(self) -> None:
        if self._conn is not None:
            self._conn.close()
            self._conn = None
