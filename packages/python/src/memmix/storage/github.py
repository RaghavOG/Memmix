from __future__ import annotations

import base64
import json
import os
import re
import subprocess
import sys
from pathlib import Path
from typing import Any

from ..config import get_repo_cache_dir
from ..types import NormalizedMessage, NormalizedSession
from .markdown import render_session_markdown


def sanitize_device_id(device_id: str | None) -> str:
    """Make a deviceId safe to use as a single path segment ([A-Za-z0-9._-], max 64, never . or ..)."""
    safe = re.sub(r"[^A-Za-z0-9._-]", "_", str(device_id or ""))[:64]
    if not safe or safe in (".", ".."):
        return "_" * max(1, len(safe))
    return safe


def _warn(msg: str) -> None:
    print(f"memmix: warning: {msg}", file=sys.stderr)


class GitHubStorageAdapter:
    name = "github"

    def __init__(self, repo: str, branch: str = "main", token: str | None = None, device_id: str = "local-device") -> None:
        self.repo = repo
        self.branch = branch or "main"
        self.token = token
        self.device_id = device_id
        self.safe_device_id = sanitize_device_id(device_id)
        safe_name = re.sub(r"[^a-z0-9._-]", "__", repo, flags=re.IGNORECASE)
        self.repo_dir = get_repo_cache_dir() / safe_name
        self._sessions: dict[str, NormalizedSession] = {}
        self._messages: dict[str, list[NormalizedMessage]] = {}
        self.synced_count = 0

    def _remote_url(self) -> str:
        if self.repo.startswith(("http://", "https://", "file://")):
            return self.repo if self.repo.endswith(".git") else f"{self.repo}.git"
        return f"https://github.com/{self.repo}.git"

    def _git_env(self) -> dict[str, str]:
        """Pass the auth header through GIT_CONFIG_* env vars so the token never appears in argv."""
        env = dict(os.environ)
        if self.token:
            basic = base64.b64encode(f"x-access-token:{self.token}".encode("utf-8")).decode("ascii")
            try:
                n = int(env.get("GIT_CONFIG_COUNT") or "0")
            except ValueError:
                n = 0
            env[f"GIT_CONFIG_KEY_{n}"] = "http.https://github.com/.extraheader"
            env[f"GIT_CONFIG_VALUE_{n}"] = f"AUTHORIZATION: basic {basic}"
            env["GIT_CONFIG_COUNT"] = str(n + 1)
        return env

    def _run_git(self, args: list[str], cwd: Path | None = None) -> str:
        res = subprocess.run(
            ["git", *args],
            cwd=str(cwd or self.repo_dir),
            capture_output=True,
            text=True,
            env=self._git_env(),
        )
        if res.returncode != 0:
            raise RuntimeError(res.stderr.strip() or res.stdout.strip() or f"git {' '.join(args)} failed")
        return res.stdout.strip()

    def connect(self) -> None:
        cache_root = get_repo_cache_dir()
        cache_root.mkdir(parents=True, exist_ok=True)
        remote_url = self._remote_url()

        if not (self.repo_dir / ".git").exists():
            self.repo_dir.mkdir(parents=True, exist_ok=True)
            try:
                self._run_git(["clone", "--branch", self.branch, "--single-branch", remote_url, str(self.repo_dir)], cwd=cache_root)
            except Exception:
                try:
                    self._run_git(["clone", remote_url, str(self.repo_dir)], cwd=cache_root)
                except Exception as exc:
                    _warn(f"could not clone {self.repo}; starting a new local repository instead: {exc}")
                    self._run_git(["init"])
                    self._run_git(["remote", "add", "origin", remote_url])
        else:
            self._run_git(["remote", "set-url", "origin", remote_url])
            try:
                self._run_git(["fetch", "origin"])
                self._run_git(["rev-parse", "--verify", f"origin/{self.branch}"])
                try:
                    self._run_git(["checkout", self.branch])
                except Exception:
                    self._run_git(["checkout", "-b", self.branch, f"origin/{self.branch}"])
                self._run_git(["pull", "--rebase", "origin", self.branch])
            except Exception as exc:
                _warn(f"could not update {self.repo} ({self.branch}) before syncing: {exc}")

        try:
            name = self._run_git(["config", "user.name"])
        except Exception:
            name = ""
        if not name:
            self._run_git(["config", "user.name", "Memmix Sync"])
            self._run_git(["config", "user.email", "memmix-sync@users.noreply.github.com"])

        readme = self.repo_dir / "README.md"
        if not readme.exists():
            readme.write_text(
                "# Memmix Backup Repository\n\nAutomated, version-controlled backup of AI coding conversations managed by [Memmix](https://github.com/RaghavOG/Memmix).\n",
                encoding="utf-8",
            )

    def upsert_session(self, session: NormalizedSession) -> None:
        self._sessions[session.id] = session
        self._flush_if_paired(session.id)

    def upsert_messages(self, session_id: str, messages: list[NormalizedMessage]) -> None:
        self._messages[session_id] = messages
        self._flush_if_paired(session_id)

    def _flush_if_paired(self, session_id: str) -> None:
        session = self._sessions.get(session_id)
        messages = self._messages.get(session_id)
        if session is None or messages is None:
            return

        safe_ext = re.sub(r"[^a-z0-9._-]", "_", session.external_id, flags=re.IGNORECASE)
        rel_dir = f"devices/{sanitize_device_id(session.device_id)}/{session.provider}/{safe_ext}"
        session_dir = self.repo_dir / rel_dir
        session_dir.mkdir(parents=True, exist_ok=True)

        s_dict = session.to_dict(include_artifacts=False)
        s_dict["artifactFiles"] = [a.filename for a in (session.artifacts or [])]
        (session_dir / "session.json").write_text(json.dumps(s_dict, indent=2), encoding="utf-8")

        jsonl = "\n".join(json.dumps(m.to_dict()) for m in messages) + ("\n" if messages else "")
        (session_dir / "messages.jsonl").write_text(jsonl, encoding="utf-8")
        (session_dir / "transcript.md").write_text(render_session_markdown(session, messages), encoding="utf-8")

        if session.artifacts:
            art_dir = session_dir / "artifacts"
            art_dir.mkdir(parents=True, exist_ok=True)
            for art in session.artifacts:
                (art_dir / Path(art.filename).name).write_text(art.content, encoding="utf-8")

        self._update_device_index(session, rel_dir)
        self.synced_count += 1

    def _update_device_index(self, session: NormalizedSession, rel_dir: str) -> None:
        idx_dir = self.repo_dir / "index" / "devices"
        idx_dir.mkdir(parents=True, exist_ok=True)
        idx_path = idx_dir / f"{sanitize_device_id(session.device_id)}.json"
        existing: list[dict[str, Any]] = []
        if idx_path.exists():
            try:
                existing = json.loads(idx_path.read_text(encoding="utf-8"))
            except Exception:
                existing = []

        by_id = {e["id"]: e for e in existing if isinstance(e, dict) and "id" in e}
        by_id[session.id] = {
            "id": session.id,
            "externalId": session.external_id,
            "provider": session.provider,
            "deviceId": session.device_id,
            "accountLabel": session.account_label,
            "title": session.title,
            "projectPath": session.project_path,
            "gitBranch": session.git_branch,
            "modelPrimary": session.model_primary,
            "messageCount": session.message_count,
            "totalInputTokens": session.total_input_tokens,
            "totalOutputTokens": session.total_output_tokens,
            "startedAt": session.started_at,
            "lastMessageAt": session.last_message_at,
            "contentHash": session.content_hash,
            "relativePath": rel_dir,
        }
        sorted_entries = sorted(by_id.values(), key=lambda x: x.get("lastMessageAt", ""), reverse=True)
        idx_path.write_text(json.dumps(sorted_entries, indent=2), encoding="utf-8")

    def close(self) -> None:
        status = self._run_git(["status", "--porcelain"])
        if not status:
            return
        self._run_git(["add", "-A"])
        plural = "" if self.synced_count == 1 else "s"
        self._run_git(["commit", "-m", f"memmix sync: {self.safe_device_id} ({self.synced_count} session{plural})"])
        try:
            self._run_git(["branch", "-M", self.branch])
        except Exception:
            pass
        self._run_git(["push", "-u", "origin", self.branch])
