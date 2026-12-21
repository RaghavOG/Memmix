from __future__ import annotations

import base64
import http.client
import json
import os
import re
import stat
import sys
import tempfile
import threading
from pathlib import Path

import pytest

from memmix.types import NormalizedMessage, NormalizedSession, NormalizedToolCall, SessionBundle


def _fake(*parts: str) -> str:
    """Build fake secret fixtures from pieces so secret scanners don't flag test data."""
    return "".join(parts)


# ---------------------------------------------------------------------------
# helpers
# ---------------------------------------------------------------------------


@pytest.fixture()
def env_home(tmp_path, monkeypatch):
    """Isolated HOME / MEMMIX_HOME and provider dirs."""
    home = tmp_path / "home"
    home.mkdir()
    monkeypatch.setenv("HOME", str(home))
    monkeypatch.setenv("USERPROFILE", str(home))
    monkeypatch.setenv("MEMMIX_HOME", str(home / ".memmix"))
    monkeypatch.setenv("MEMMIX_ANTIGRAVITY_DIR", str(home / ".gemini" / "antigravity"))
    monkeypatch.setenv("CLAUDE_CONFIG_DIR", str(home / ".claude"))
    monkeypatch.setenv("CODEX_HOME", str(home / ".codex"))
    monkeypatch.setenv("CURSOR_DATA_DIR", str(home / ".cursor"))
    monkeypatch.setenv("GEMINI_CLI_HOME", str(home / ".gemini" / "tmp"))
    monkeypatch.setenv("COPILOT_HOME", str(home / ".copilot"))
    for var in ("MEMMIX_GITHUB_TOKEN", "MEMMIX_MONGODB_URI", "MEMMIX_POSTGRES_URI"):
        monkeypatch.delenv(var, raising=False)
    return home


def _write_claude_session(home: Path, name: str = "sess-1") -> Path:
    d = home / ".claude" / "projects" / "-tmp-proj"
    d.mkdir(parents=True, exist_ok=True)
    f = d / f"{name}.jsonl"
    f.write_text(
        json.dumps({"type": "user", "timestamp": "2026-12-15T10:05:00.123Z", "cwd": "/tmp/proj", "message": {"role": "user", "content": "Inspect routes"}})
        + "\n"
        + json.dumps({"type": "assistant", "timestamp": "2026-12-15T10:05:10.5Z", "message": {"id": "msg_1", "role": "assistant", "model": "claude-sonnet-4-5", "usage": {"input_tokens": 10, "output_tokens": 5}, "content": [{"type": "text", "text": "Routes healthy."}]}})
        + "\n",
        encoding="utf-8",
    )
    return f


class _Server:
    def __init__(self, server, port, index):
        self.server, self.port, self.index = server, port, index
        self.thread = threading.Thread(target=server.serve_forever, daemon=True)
        self.thread.start()
        self.token = self._fetch_token()

    def _fetch_token(self) -> str:
        status, _h, body = self.request("GET", "/")
        assert status == 200
        m = re.search(r'<meta name="memmix-token" content="([0-9a-f]{64})">', body.decode("utf-8"))
        assert m
        return m.group(1)

    def request(self, method, path, body=None, headers=None, host=None):
        conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=10)
        h = {"Host": host or f"127.0.0.1:{self.port}"}
        h.update(headers or {})
        try:
            conn.request(method, path, body=body, headers=h)
            resp = conn.getresponse()
            return resp.status, dict(resp.getheaders()), resp.read()
        finally:
            conn.close()

    def api(self, method, path, payload=None, headers=None, **kw):
        h = {"X-Memmix-Token": self.token}
        body = None
        if payload is not None:
            body = json.dumps(payload).encode("utf-8")
            h["Content-Type"] = "application/json"
        h.update(headers or {})
        return self.request(method, path, body=body, headers=h, **kw)

    def close(self):
        self.server.shutdown()
        self.server.server_close()
        self.index.close()


@pytest.fixture()
def server(env_home):
    from memmix.serve import start_local_server

    _write_claude_session(env_home)
    srv, port, index = start_local_server(port=0, open_browser=False, sync_fn=lambda: None)
    s = _Server(srv, port, index)
    try:
        yield s
    finally:
        s.close()


# ---------------------------------------------------------------------------
# serve: protocol checks
# ---------------------------------------------------------------------------


def test_serve_security_protocol(server, env_home):
    # HTML carries the token meta tag inside <head>.
    status, _h, body = server.request("GET", "/")
    html = body.decode("utf-8")
    head = html[: html.index("</head>")]
    assert f'<meta name="memmix-token" content="{server.token}">' in head

    # wrong Host -> 403 (even for the HTML page and with a valid token)
    assert server.request("GET", "/", host="evil.example:80")[0] == 403
    assert server.api("GET", "/api/sessions", host=f"evil.example:{server.port}")[0] == 403
    assert server.api("GET", "/api/sessions", host="127.0.0.1:1")[0] == 403
    assert server.api("GET", "/api/sessions", host=f"localhost:{server.port}")[0] == 200
    assert server.api("GET", "/api/sessions", host=f"[::1]:{server.port}")[0] == 200

    # missing / wrong token -> 403
    st, _h, b = server.request("GET", "/api/sessions")
    assert st == 403 and "error" in json.loads(b)
    assert server.request("GET", "/api/sessions", headers={"X-Memmix-Token": "0" * 64})[0] == 403
    assert server.request("GET", "/api/health")[0] == 403
    assert server.request("GET", "/api/events")[0] == 403

    # valid token -> 200
    st, _h, b = server.api("GET", "/api/sessions")
    assert st == 200 and len(json.loads(b)["sessions"]) == 1

    # foreign Origin on POST -> 403; same-origin Origin is fine
    st, _h, _b = server.api("POST", "/api/vault/verify", {}, headers={"Origin": "http://evil.example"})
    assert st == 403
    st, _h, _b = server.api("POST", "/api/vault/verify", {}, headers={"Origin": f"http://127.0.0.1:{server.port}"})
    assert st == 200

    # text/plain POST -> 415 (403/415 allowed by spec)
    st, _h, _b = server.request(
        "POST", "/api/config", body=b'{"deviceId":"x"}', headers={"X-Memmix-Token": server.token, "Content-Type": "text/plain"}
    )
    assert st in (403, 415)
    # no Content-Type at all is refused too
    st, _h, _b = server.request("POST", "/api/vault/verify", body=b"{}", headers={"X-Memmix-Token": server.token})
    assert st in (403, 415)

    # token in query string is only accepted for /api/artifact
    assert server.request("GET", f"/api/sessions?token={server.token}")[0] == 403

    # bad percent-encoding -> 400
    assert server.api("GET", "/api/sessions/%zz")[0] == 400
    assert server.api("GET", "/api/sessions/%E0%A4")[0] == 400

    # body caps: >1 MiB JSON -> 413 ; import allows more
    st, _h, _b = server.request(
        "POST",
        "/api/config",
        body=b"{}",
        headers={"X-Memmix-Token": server.token, "Content-Type": "application/json", "Content-Length": str(2 * 1024 * 1024)},
    )
    assert st == 413
    st, _h, _b = server.request(
        "POST",
        "/api/import",
        body=b"{}",
        headers={"X-Memmix-Token": server.token, "Content-Type": "application/json", "Content-Length": str(51 * 1024 * 1024)},
    )
    assert st == 413
    big_raw = json.dumps([{"uuid": "x", "name": "big", "chat_messages": [{"uuid": "m", "sender": "human", "text": "a" * (1_200_000)}]}])
    st, _h, b = server.api("POST", "/api/import", {"source": "claude-web", "rawJson": big_raw})
    assert st == 200, b

    # other methods are refused but still guarded
    assert server.request("DELETE", "/api/sessions")[0] == 403
    assert server.api("DELETE", "/api/sessions", headers={"Content-Type": "application/json"})[0] == 405


def test_serve_artifact_rules(server, env_home):
    art_dir = env_home / ".claude" / "projects" / "-tmp-proj"
    png = art_dir / "shot.png"
    png.write_bytes(b"\x89PNG\r\n\x1a\nfake")
    js = art_dir / "data.json"
    js.write_text("{}", encoding="utf-8")
    svg = art_dir / "pic.svg"
    svg.write_text("<svg onload='alert(1)'/>", encoding="utf-8")
    secrets_dir = env_home / ".memmix" / "secrets"
    secrets_dir.mkdir(parents=True, exist_ok=True)
    secret_png = secrets_dir / "x.png"
    secret_png.write_bytes(b"\x89PNG")
    outside = env_home.parent / "outside.png"
    outside.write_bytes(b"\x89PNG")
    link = art_dir / "escape.png"
    link_json = art_dir / "sneaky.png"
    try:
        os.symlink(outside, link)
        os.symlink(js, link_json)
        can_symlink = True
    except OSError:  # Windows without Developer Mode
        can_symlink = False

    from urllib.parse import quote

    def get(p: Path, use_query_token=False):
        if use_query_token:
            return server.request("GET", f"/api/artifact?path={quote(str(p))}&token={server.token}")
        return server.api("GET", f"/api/artifact?path={quote(str(p))}")

    st, h, b = get(png)
    assert st == 200 and h["Content-Type"] == "image/png" and b.startswith(b"\x89PNG")
    assert get(png, use_query_token=True)[0] == 200
    assert server.request("GET", f"/api/artifact?path={quote(str(png))}")[0] == 403  # no token at all
    assert get(js)[0] == 403
    assert get(svg)[0] == 403
    assert get(secret_png)[0] == 403
    assert get(outside)[0] == 403
    if can_symlink:
        assert get(link)[0] == 403  # symlink resolved with realpath before containment check
        assert get(link_json)[0] == 403  # realpath extension is .json
    assert get(art_dir / "missing.png")[0] == 404


def test_serve_config_validation(server, env_home, tmp_path):
    good_dir = tmp_path / "custom-claude"
    good_dir.mkdir()
    cases = [
        {"providers": {"claude-code": {"enabled": True, "customPath": "relative/dir"}}},
        {"providers": {"claude-code": {"enabled": True, "customPath": str(tmp_path / "nope")}}},
        {"providers": {"claude-code": {"enabled": True, "customPath": "/"}}},
        {"providers": {"claude-code": {"enabled": True, "customPath": str(env_home)}}},
        {"providers": {"claude-code": {"enabled": True, "customPath": str(env_home) + "/"}}},
        {"providers": {"not-a-provider": {"enabled": True}}},
        {"deviceId": "../evil"},
        {"deviceId": ".."},
        {"deviceId": "."},
        {"deviceId": "a" * 65},
        {"deviceId": "has space"},
    ]
    for payload in cases:
        st, _h, b = server.api("POST", "/api/config", payload)
        assert st == 400, (payload, b)
        assert "error" in json.loads(b)

    st, _h, b = server.api(
        "POST",
        "/api/config",
        {"deviceId": "laptop-01.work_x", "providers": {"claude-code": {"enabled": True, "customPath": str(good_dir)}}},
    )
    assert st == 200, b
    cfg = json.loads(b)["config"]
    assert cfg["deviceId"] == "laptop-01.work_x"
    assert cfg["providers"]["claude-code"]["customPath"] == str(good_dir)

    # invalid JSON body -> 400
    st, _h, _b = server.request(
        "POST", "/api/config", body=b"{not json", headers={"X-Memmix-Token": server.token, "Content-Type": "application/json"}
    )
    assert st == 400


def test_serve_handoff_unknown_target_and_concurrency(server):
    st, _h, b = server.api("GET", "/api/sessions")
    sid = json.loads(b)["sessions"][0]["id"]
    st, _h, b = server.api("POST", "/api/handoff", {"sessionId": sid, "toProvider": "notepad"})
    assert st == 400 and "Unknown handoff target" in json.loads(b)["error"]

    errors: list[str] = []

    def worker(i: int) -> None:
        for _ in range(5):
            path = ["/api/sessions", "/api/search?q=routes", "/api/overview?range=all", "/api/projects"][i % 4]
            st, _h, body = server.api("GET", path)
            if st != 200:
                errors.append(f"{path}: {st} {body[:200]!r}")

    threads = [threading.Thread(target=worker, args=(i,)) for i in range(8)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    assert not errors
    assert isinstance(server.index._lock, type(threading.RLock()))


def test_ui_html_has_no_inline_handlers_and_sends_token():
    html = (Path(__import__("memmix").__file__).parent / "assets" / "local_ui.html").read_text(encoding="utf-8")
    assert not re.search(r"\son[a-z]+=\"", html.split("<script>", 1)[1]), "inline event handler left in generated HTML"
    assert "onclick=" not in html
    assert "X-Memmix-Token" in html
    assert "new EventSource" not in html
    assert html.count("fetch(") == 1  # single fetch wrapper
    assert "document.addEventListener('click'" in html
    esc_body = html[html.index("function esc(s)"): html.index("function fmtTok")]
    assert "&quot;" in esc_body and "&#39;" in esc_body


def test_parse_iso_ts_python310_forms():
    from memmix.serve import _normalize_iso, _parse_iso_ts

    base = _parse_iso_ts("2026-12-15T10:05:00+00:00")
    assert base > 0
    assert _parse_iso_ts("2026-12-15T10:05:00Z") == base
    assert _parse_iso_ts("2026-12-15T10:05:00.000Z") == base
    assert _parse_iso_ts("2026-12-15T10:05:00.5Z") == base + 500
    assert _parse_iso_ts("2026-12-15T10:05:00.123456789Z") == pytest.approx(base + 123.456, abs=0.01)
    assert _parse_iso_ts("2026-12-15T11:05:00+0100") == base
    assert _parse_iso_ts("2026-12-15T10:05Z") == base
    assert _normalize_iso("2026-12-15T10:05:00.1Z") == "2026-12-15T10:05:00.100000+00:00"
    assert _parse_iso_ts("garbage") == 0.0
    assert _parse_iso_ts("") == 0.0
    assert _parse_iso_ts(None) == 0.0  # type: ignore[arg-type]


# ---------------------------------------------------------------------------
# redaction
# ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    "raw,secret",
    [
        ("key sk_live_abcdefghij1234 here", "sk_live_abcdefghij1234"),
        ("rk_test_ABCDEFGHIJKL", "rk_test_ABCDEFGHIJKL"),
        ("pk_live_0123456789ab", "pk_live_0123456789ab"),
        ("jwt " + _fake("eyJhbGciOiJIUzI1NiJ9", ".", "eyJzdWIiOiIxMjM0NTY3ODkwIn0", ".", "abcdefghijklmnopqrstuv"), _fake("eyJzdWIi", "OiIxMjM0NTY3ODkwIn0")),
        ("export AWS_SECRET_ACCESS_KEY=" + _fake("wJalr", "XUtnFEMI/K7MDENG/", "bPxRfiCYEX"), _fake("wJalr", "XUtnFEMI")),
        ("    aws_secret_access_key = " + _fake("wJalr", "XUtnFEMIK7MDENG"), _fake("wJalr", "XUtnFEMIK7MDENG")),
        ("db_passwd='hunter2hunter2'", "hunter2hunter2"),
        ("MY_CREDENTIAL=abcdefgh12345", "abcdefgh12345"),
        ("app_pwd=abcdefgh12345", "abcdefgh12345"),
        ('{"api_key": "abcd1234efgh5678"}', "abcd1234efgh5678"),
        ("apiKey: abcd1234efgh5678", "abcd1234efgh5678"),
        ("client_secret: 'zyxw9876vuts5432'", "zyxw9876vuts5432"),
        ("x-api-key: " + _fake("abcdef", "1234567890"), _fake("abcdef", "1234567890")),
        ("curl -H 'X-API-KEY: abcdef1234567890' https://x", "abcdef1234567890"),
        ("use Bearer abcdefghij0123456789xyz now", "abcdefghij0123456789xyz"),
        ("-----BEGIN DSA PRIVATE KEY-----\nMIIBuwSECRETBODY\n-----END DSA PRIVATE KEY-----", "MIIBuwSECRETBODY"),
        ("-----BEGIN ENCRYPTED PRIVATE KEY-----\nMIIBuwSECRETBODY\n-----END ENCRYPTED PRIVATE KEY-----", "MIIBuwSECRETBODY"),
        ("-----BEGIN PRIVATE KEY-----\nMIIBuwSECRETBODY\n-----END PRIVATE KEY-----", "MIIBuwSECRETBODY"),
        ("redis://:s3cretpw@cache:6379/0", "s3cretpw"),
        ("postgres://admin:pa/ss/word@db:5432/x", "pa/ss/word"),
    ],
)
def test_redaction_new_patterns(raw, secret):
    from memmix.redact import redact_secrets

    out = redact_secrets(raw)
    assert secret not in out, out
    assert "[REDACTED:" in out


@pytest.mark.parametrize(
    "text",
    [
        "the token count is high",
        "please fill the password field",
        "Use Bearer authentication for this API",
        "max_tokens: 4096",
        "    sort_key = lambda item: item.score",
        "api_key = os.environ['OPENAI']",
        "token_count = 123",
        "password: null",
        "KEY=short",
        "The secret to good code is tests.",
    ],
)
def test_redaction_no_false_positive(text):
    from memmix.redact import redact_secrets

    assert redact_secrets(text) == text


def test_redact_value_deep():
    from memmix.redact import redact_value

    val = {"cmd": "export GITHUB_TOKEN=ghp_1234567890abcdef1234567890abcdef1234", "nested": [{"k": "sk_live_abcdefghij1234"}, 3, None], "n": 1}
    out = redact_value(val)
    dumped = json.dumps(out)
    assert "ghp_1234567890abcdef" not in dumped and "sk_live_abcdefghij1234" not in dumped
    assert out["n"] == 1 and out["nested"][1] == 3 and out["nested"][2] is None


def test_providers_redact_tool_inputs_titles_and_dedupe_usage(env_home):
    from memmix.providers.claude_code import ClaudeCodeProvider
    from memmix.providers.codex import CodexProvider

    d = env_home / ".claude" / "projects" / "-tmp-x"
    d.mkdir(parents=True)
    f = d / "cc-redact.jsonl"
    secret = "ghp_1234567890abcdef1234567890abcdef1234"
    usage = {"input_tokens": 100, "output_tokens": 50, "cache_read_input_tokens": 7}
    lines = [
        {"type": "custom-title", "customTitle": f"deploy with {secret}"},
        {"type": "user", "uuid": "u1", "timestamp": "2026-12-15T10:00:00Z", "message": {"role": "user", "content": "go"}},
        # one API message split over three content-block lines, each repeating usage
        {"type": "assistant", "uuid": "a1", "requestId": "req_1", "timestamp": "2026-12-15T10:00:01Z", "message": {"id": "msg_A", "role": "assistant", "usage": usage, "content": [{"type": "thinking", "thinking": "hmm"}]}},
        {"type": "assistant", "uuid": "a2", "requestId": "req_1", "timestamp": "2026-12-15T10:00:02Z", "message": {"id": "msg_A", "role": "assistant", "usage": usage, "content": [{"type": "text", "text": "ok"}]}},
        {"type": "assistant", "uuid": "a3", "requestId": "req_1", "timestamp": "2026-12-15T10:00:03Z", "message": {"id": "msg_A", "role": "assistant", "usage": usage, "content": [{"type": "tool_use", "id": "t1", "name": "Bash", "input": {"command": f"export GITHUB_TOKEN={secret}", "env": [{"v": "sk_live_abcdefghij1234"}]}}]}},
        # no message.id -> falls back to requestId
        {"type": "assistant", "uuid": "a4", "requestId": "req_2", "timestamp": "2026-12-15T10:00:04Z", "message": {"role": "assistant", "usage": usage, "content": [{"type": "text", "text": "a"}]}},
        {"type": "assistant", "uuid": "a5", "requestId": "req_2", "timestamp": "2026-12-15T10:00:05Z", "message": {"role": "assistant", "usage": usage, "content": [{"type": "text", "text": "b"}]}},
    ]
    f.write_text("\n".join(json.dumps(l) for l in lines), encoding="utf-8")
    p = ClaudeCodeProvider()
    disc = [x for x in p.discover() if x.external_id == "cc-redact"][0]
    b = p.parse(disc, "dev", "default", True)
    assert b is not None
    assert secret not in b.session.title and "[REDACTED:" in b.session.title
    dumped = json.dumps([m.to_dict() for m in b.messages])
    assert secret not in dumped and "sk_live_abcdefghij1234" not in dumped
    assert b.session.total_input_tokens == 200
    assert b.session.total_output_tokens == 100
    assert b.session.total_cache_read_tokens == 14

    raw = p.parse(disc, "dev", "default", False)
    assert raw is not None and secret in raw.session.title
    assert raw.session.content_hash != b.session.content_hash  # redact flag is part of the hash

    # Codex function_call arguments are redacted too
    cx = env_home / ".codex" / "sessions" / "2026" / "12" / "15"
    cx.mkdir(parents=True)
    (cx / "rollout-x.jsonl").write_text(
        "\n".join(
            json.dumps(l)
            for l in [
                {"type": "response_item", "payload": {"type": "message", "role": "user", "content": [{"type": "input_text", "text": "hi"}]}},
                {"type": "response_item", "payload": {"type": "function_call", "name": "shell", "call_id": "c1", "arguments": json.dumps({"cmd": f"echo {secret}"})}},
            ]
        ),
        encoding="utf-8",
    )
    cp = CodexProvider()
    cb = cp.parse(cp.discover()[0], "dev", "default", True)
    assert cb is not None and secret not in json.dumps([m.to_dict() for m in cb.messages])


def test_content_hash_detects_in_place_edits(env_home):
    from memmix.providers.antigravity import AntigravityProvider
    from memmix.providers.claude_code import ClaudeCodeProvider
    from memmix.providers.codex import CodexProvider

    f = _write_claude_session(env_home, "hash-1")
    p = ClaudeCodeProvider()
    disc = [x for x in p.discover() if x.external_id == "hash-1"][0]
    h1 = p.parse(disc, "dev", "default", True).session.content_hash
    f.write_text(f.read_text(encoding="utf-8").replace("Routes healthy.", "Routes BROKEN."), encoding="utf-8")
    h2 = p.parse(disc, "dev", "default", True).session.content_hash
    assert h1 != h2  # same count + same last timestamp, different content

    cx = env_home / ".codex" / "sessions" / "2026" / "12" / "16"
    cx.mkdir(parents=True)
    cf = cx / "rollout-h.jsonl"

    def write_codex(text):
        cf.write_text(
            json.dumps({"timestamp": "2026-12-16T00:00:00Z", "type": "response_item", "payload": {"type": "message", "role": "user", "content": [{"type": "input_text", "text": text}]}}),
            encoding="utf-8",
        )

    cp = CodexProvider()
    write_codex("first")
    c1 = cp.parse(cp.discover()[0], "dev", "default", True).session.content_hash
    write_codex("second")
    c2 = cp.parse(cp.discover()[0], "dev", "default", True).session.content_hash
    assert c1 != c2

    logs = env_home / ".gemini" / "antigravity" / "brain" / "agy-h" / ".system_generated" / "logs"
    logs.mkdir(parents=True)
    tf = logs / "transcript.jsonl"
    ap = AntigravityProvider()
    tf.write_text(json.dumps({"step_index": 0, "source": "USER_EXPLICIT", "type": "USER_INPUT", "created_at": "2026-12-15T10:00:00Z", "content": "one"}), encoding="utf-8")
    a1 = ap.parse(ap.discover()[0], "dev", "default", True).session.content_hash
    tf.write_text(json.dumps({"step_index": 0, "source": "USER_EXPLICIT", "type": "USER_INPUT", "created_at": "2026-12-15T10:00:00Z", "content": "two"}), encoding="utf-8")
    a2 = ap.parse(ap.discover()[0], "dev", "default", True).session.content_hash
    assert a1 != a2


# ---------------------------------------------------------------------------
# handoff
# ---------------------------------------------------------------------------


def _bundle(n_pairs: int, with_thinking: bool = False) -> SessionBundle:
    msgs: list[NormalizedMessage] = []
    for i in range(n_pairs):
        msgs.append(NormalizedMessage(id=f"u{i}", session_id="s", sequence_index=len(msgs), role="user", content=f"question {i}", created_at=f"2026-12-15T10:{i % 60:02d}:00Z"))
        msgs.append(
            NormalizedMessage(
                id=f"a{i}",
                session_id="s",
                sequence_index=len(msgs),
                role="assistant",
                content=f"answer {i}",
                thinking=f"private reasoning {i}" if with_thinking else None,
                created_at=f"2026-12-15T10:{i % 60:02d}:30Z",
            )
        )
    session = NormalizedSession(
        id="claude-code:dev:s", external_id="s", provider="claude-code", device_id="dev", account_label="default",
        title="t", message_count=len(msgs), total_input_tokens=0, total_output_tokens=0, total_cache_read_tokens=0,
        started_at=msgs[0].created_at, last_message_at=msgs[-1].created_at, source_file="/tmp/x", content_hash="h",
    )
    return SessionBundle(session=session, messages=msgs)


def test_handoff_max_messages_caps_total():
    from memmix.handoff import select_handoff_messages

    b = _bundle(100)
    for cap in (1, 5, 10, 25, 80):
        conv = select_handoff_messages(b.messages, max_messages=cap)["conversation"]
        assert len(conv) <= cap, (cap, len(conv))
        assert conv[-1].id == "a99"  # the latest turn is always kept
    conv = select_handoff_messages(b.messages, max_messages=40)["conversation"]
    assert len(conv) == 40
    ids = [m.id for m in conv]
    assert ids == sorted(ids, key=lambda x: [m.id for m in b.messages].index(x))  # original order


def test_handoff_include_thinking_and_unknown_target(env_home):
    from memmix.handoff import perform_handoff

    # A short cwd: it is repeated inside the transcript path, which Windows limits to 260 characters.
    tmp_path = Path(tempfile.mkdtemp())

    b = _bundle(3, with_thinking=True)
    res = perform_handoff(b, "claude-code", cwd=str(tmp_path), include_thinking=True)
    body = Path(res.target_file_path).read_text(encoding="utf-8")
    assert "private reasoning 2" in body
    assert "private reasoning 2" in Path(res.handoff_markdown_path).read_text(encoding="utf-8")

    res2 = perform_handoff(b, "codex", cwd=str(tmp_path), include_thinking=False)
    assert "private reasoning" not in Path(res2.target_file_path).read_text(encoding="utf-8")

    res3 = perform_handoff(_bundle(50), "claude-code", cwd=str(tmp_path), max_messages=10)
    lines = [json.loads(l) for l in Path(res3.target_file_path).read_text(encoding="utf-8").splitlines() if l.strip()]
    assert len(lines) - 1 <= 10  # minus the root system record

    with pytest.raises(ValueError):
        perform_handoff(b, "notepad", cwd=str(tmp_path))  # type: ignore[arg-type]


# ---------------------------------------------------------------------------
# vault ledger
# ---------------------------------------------------------------------------


def test_vault_verify_missing_fields_is_failure(env_home):
    from memmix.config import get_vault_dir
    from memmix.vault import archive_bundles_to_vault, verify_vault_integrity

    archive_bundles_to_vault([_bundle(2)])
    ledger = get_vault_dir() / "ledger.jsonl"
    lines = ledger.read_text(encoding="utf-8").splitlines()
    entry = json.loads(lines[0])
    del entry["blobHash"]
    ledger.write_text(json.dumps(entry) + "\n" + "[1,2]\n", encoding="utf-8")
    res = verify_vault_integrity()
    assert res["ok"] is False
    assert any("missing field" in e for e in res["errors"])
    assert any("not a JSON object" in e for e in res["errors"])


# ---------------------------------------------------------------------------
# credentials
# ---------------------------------------------------------------------------


def _mode(p: Path) -> int:
    return stat.S_IMODE(p.stat().st_mode)


@pytest.mark.skipif(sys.platform == "win32", reason="POSIX permissions")
def test_file_vault_permissions_key_and_roundtrip(env_home, monkeypatch):
    from memmix import credentials

    monkeypatch.setattr(credentials.platform, "system", lambda: "Plan9")
    assert credentials.set_secret("github_token", "tok-123") == "encrypted-vault"
    sdir = env_home / ".memmix" / "secrets"
    assert _mode(sdir) == 0o700
    assert _mode(sdir / "py-vault.json") == 0o600
    key = sdir / "vault.key"
    assert key.exists() and _mode(key) == 0o600 and len(key.read_bytes()) == 32
    doc = json.loads((sdir / "py-vault.json").read_text())
    assert doc["version"] == 2 and "tok-123" not in json.dumps(doc)
    assert credentials.get_secret("github_token") == "tok-123"
    assert credentials.get_secret("mongodb_uri") is None
    assert "obfuscation" in (credentials._xor_obfuscate.__doc__ or "").lower()


def test_legacy_vault_migrates_to_random_key(env_home, monkeypatch):
    from memmix import credentials

    monkeypatch.setattr(credentials.platform, "system", lambda: "Plan9")
    sdir = env_home / ".memmix" / "secrets"
    sdir.mkdir(parents=True)
    legacy = {"postgres_uri": base64.b64encode(credentials._xor_obfuscate(b"postgres://u:p@h/db", credentials._legacy_key())).decode()}
    (sdir / "py-vault.json").write_text(json.dumps(legacy), encoding="utf-8")
    assert credentials.get_secret("postgres_uri") == "postgres://u:p@h/db"
    doc = json.loads((sdir / "py-vault.json").read_text())
    assert doc.get("version") == 2  # re-encrypted with the random key
    assert (sdir / "vault.key").exists()
    assert credentials.get_secret("postgres_uri") == "postgres://u:p@h/db"


def test_undecryptable_vault_raises_and_is_not_overwritten(env_home, monkeypatch):
    from memmix import credentials

    monkeypatch.setattr(credentials.platform, "system", lambda: "Plan9")
    credentials.set_secret("github_token", "tok-abc")
    sdir = env_home / ".memmix" / "secrets"
    (sdir / "vault.key").write_bytes(os.urandom(32))  # wrong key
    before = (sdir / "py-vault.json").read_bytes()
    with pytest.raises(credentials.VaultError):
        credentials.get_secret("github_token")
    with pytest.raises(credentials.VaultError):
        credentials.set_secret("mongodb_uri", "mongodb://x")
    assert (sdir / "py-vault.json").read_bytes() == before

    (sdir / "py-vault.json").write_text("{not json", encoding="utf-8")
    with pytest.raises(credentials.VaultError):
        credentials.set_secret("mongodb_uri", "mongodb://x")
    assert (sdir / "py-vault.json").read_text() == "{not json"


def test_secret_tool_stdin_and_fallbacks(env_home, monkeypatch):
    from memmix import credentials

    monkeypatch.setattr(credentials.platform, "system", lambda: "Linux")
    calls: list[dict] = []

    class Res:
        def __init__(self, rc, out=""):
            self.returncode, self.stdout, self.stderr = rc, out, ""

    def ok_run(cmd, **kw):
        calls.append({"cmd": cmd, **kw})
        return Res(0)

    monkeypatch.setattr(credentials.subprocess, "run", ok_run)
    assert credentials.set_secret("github_token", "s3cr3t-value") == "linux-secret-service"
    assert "s3cr3t-value" not in " ".join(calls[0]["cmd"])
    assert calls[0]["input"] == b"s3cr3t-value"

    def missing(cmd, **kw):
        raise FileNotFoundError(cmd[0])

    monkeypatch.setattr(credentials.subprocess, "run", missing)
    assert credentials.set_secret("github_token", "v1") == "encrypted-vault"
    assert credentials.get_secret("github_token") == "v1"

    monkeypatch.setattr(credentials.subprocess, "run", lambda cmd, **kw: Res(1))
    assert credentials.set_secret("mongodb_uri", "mongodb://a") == "encrypted-vault"
    assert credentials.get_secret("mongodb_uri") == "mongodb://a"


# ---------------------------------------------------------------------------
# storage
# ---------------------------------------------------------------------------


class _FakeAdapter:
    def __init__(self, name, fail_on=()):
        self.name = name
        self.fail_on = set(fail_on)
        self.calls: list[str] = []

    def connect(self):
        if "connect" in self.fail_on:
            raise RuntimeError(f"{self.name} connect boom")

    def upsert_session(self, session):
        self.calls.append("session")
        if "upsert_session" in self.fail_on:
            raise RuntimeError(f"{self.name} session boom")

    def upsert_messages(self, sid, messages):
        self.calls.append("messages")
        if "upsert_messages" in self.fail_on:
            raise RuntimeError(f"{self.name} messages boom")

    def close(self):
        self.calls.append("close")
        if "close" in self.fail_on:
            raise RuntimeError(f"{self.name} close boom")


def test_multi_storage_records_failures():
    from memmix.storage import MultiStorageAdapter, MultiStorageError

    a, b = _FakeAdapter("github"), _FakeAdapter("postgres", fail_on={"upsert_messages", "close"})
    m = MultiStorageAdapter([a, b])
    m.connect()
    bundle = _bundle(1)
    m.upsert_session(bundle.session)
    with pytest.raises(MultiStorageError) as ei:
        m.upsert_messages(bundle.session.id, bundle.messages)
    assert ei.value.failures[0].adapter_name == "postgres"
    assert a.calls == ["session", "messages"]  # every adapter is still tried
    with pytest.raises(MultiStorageError):
        m.close()
    assert a.calls[-1] == "close"
    assert [(f.adapter_name, f.operation) for f in m.failures] == [("postgres", "upsert_messages"), ("postgres", "close")]
    assert m.failed_adapter_names() == {"postgres"}


def _setup_sync(env_home, monkeypatch, adapters):
    from memmix import cli
    from memmix.config import create_default_config, save_config
    from memmix.storage import MultiStorageAdapter

    cfg = create_default_config("dev")
    cfg["storage"] = "github+postgres"
    save_config(cfg)
    _write_claude_session(env_home, "sync-1")
    monkeypatch.setattr(cli, "_build_storage", lambda config: MultiStorageAdapter(adapters) if len(adapters) > 1 else adapters[0])
    monkeypatch.setattr(cli, "archive_bundles_to_vault", lambda bundles: {"archivedCount": 0, "totalSessions": 0})
    return cli


def test_sync_marks_synced_only_when_all_adapters_succeed(env_home, monkeypatch):
    from click.testing import CliRunner

    from memmix.config import load_sync_state

    cli = _setup_sync(env_home, monkeypatch, [_FakeAdapter("github"), _FakeAdapter("postgres", fail_on={"upsert_messages"})])
    res = CliRunner().invoke(cli.cli, ["sync"])
    assert res.exit_code != 0
    assert "storage failure" in res.output
    state = load_sync_state()
    assert state["files"] == {}
    assert state["destinations"]["postgres"]["lastError"]
    assert state["destinations"]["github"]["lastError"] is None

    cli = _setup_sync(env_home, monkeypatch, [_FakeAdapter("github"), _FakeAdapter("postgres")])
    res = CliRunner().invoke(cli.cli, ["sync"])
    assert res.exit_code == 0, res.output
    assert len(load_sync_state()["files"]) == 1


def test_sync_close_failure_keeps_files_pending(env_home, monkeypatch):
    from click.testing import CliRunner

    from memmix.config import load_sync_state

    cli = _setup_sync(env_home, monkeypatch, [_FakeAdapter("github", fail_on={"close"})])
    res = CliRunner().invoke(cli.cli, ["sync"])
    assert res.exit_code != 0
    assert load_sync_state()["files"] == {}

    cli = _setup_sync(env_home, monkeypatch, [_FakeAdapter("github"), _FakeAdapter("mongodb", fail_on={"connect"})])
    res = CliRunner().invoke(cli.cli, ["sync"])
    assert res.exit_code != 0  # a destination failed to connect: reported, non-zero
    assert len(load_sync_state()["files"]) == 1  # every *active* adapter succeeded


def test_github_device_id_sanitized_and_token_via_env(env_home, monkeypatch, capsys):
    from memmix.storage import github as gh

    assert gh.sanitize_device_id("../../etc") == ".._.._etc"
    assert gh.sanitize_device_id("..") == "__"
    assert gh.sanitize_device_id("a/b\\c d") == "a_b_c_d"
    assert gh.sanitize_device_id("") == "_"

    seen: list[dict] = []

    class Res:
        def __init__(self, rc=0, out="", err=""):
            self.returncode, self.stdout, self.stderr = rc, out, err

    def fake_run(cmd, **kw):
        seen.append({"cmd": cmd, "env": kw.get("env") or {}})
        if cmd[1] == "fetch":
            return Res(1, err="fatal: could not read from remote")
        if cmd[1:3] == ["config", "user.name"]:
            return Res(0, out="Me")
        return Res(0)

    monkeypatch.setattr(gh.subprocess, "run", fake_run)
    monkeypatch.delenv("GIT_CONFIG_COUNT", raising=False)
    adapter = gh.GitHubStorageAdapter(repo="owner/repo", token="ghp_SECRETSECRETSECRET", device_id="../evil")
    (adapter.repo_dir / ".git").mkdir(parents=True)
    adapter.connect()
    err = capsys.readouterr().err
    assert "warning" in err and "could not read from remote" in err
    for call in seen:
        assert not any("SECRET" in part for part in call["cmd"]), call["cmd"]
        assert "-c" not in call["cmd"]
    env = seen[0]["env"]
    assert env["GIT_CONFIG_COUNT"] == "1"
    assert env["GIT_CONFIG_KEY_0"] == "http.https://github.com/.extraheader"
    assert env["GIT_CONFIG_VALUE_0"].startswith("AUTHORIZATION: basic ")

    b = _bundle(1)
    b.session.device_id = "../evil"
    adapter.upsert_session(b.session)
    adapter.upsert_messages(b.session.id, b.messages)
    written = list((adapter.repo_dir / "devices").iterdir())
    assert [p.name for p in written] == [".._evil"]
    assert (adapter.repo_dir / "index" / "devices" / ".._evil.json").exists()


class _FakeCursor:
    def __init__(self, log, fail_insert=False):
        self.log, self.fail_insert = log, fail_insert

    def execute(self, sql, params=None):
        self.log.append(" ".join(sql.split()))
        if self.fail_insert and "INSERT" in sql:
            raise RuntimeError("duplicate key")

    def close(self):
        pass


class _FakeConn:
    def __init__(self, fail_insert=False):
        self.log: list[str] = []
        self.fail_insert = fail_insert

    def cursor(self):
        return _FakeCursor(self.log, self.fail_insert)

    def commit(self):
        self.log.append("COMMIT")

    def rollback(self):
        self.log.append("ROLLBACK")


def test_postgres_messages_delete_then_upsert_and_rollback():
    from memmix.storage.postgres import PostgresStorageAdapter

    pg = PostgresStorageAdapter("postgres://u:p@localhost/db")
    pg._conn = _FakeConn()
    b = _bundle(2)
    pg.upsert_messages(b.session.id, b.messages)
    log = pg._conn.log
    assert log[0].startswith('DELETE FROM "public".memmix_messages WHERE session_id')
    assert sum("ON CONFLICT (id) DO UPDATE" in l for l in log) == 4
    assert log[-1] == "COMMIT"

    pg._conn = _FakeConn(fail_insert=True)
    with pytest.raises(RuntimeError):
        pg.upsert_messages(b.session.id, b.messages)
    assert pg._conn.log[-1] == "ROLLBACK" and "COMMIT" not in pg._conn.log

    pg._conn = _FakeConn(fail_insert=True)
    with pytest.raises(RuntimeError):
        pg.upsert_session(b.session)
    assert pg._conn.log[-1] == "ROLLBACK"


def test_postgres_ssl_defaults():
    from memmix.storage.postgres import resolve_ssl_context

    assert resolve_ssl_context("postgres://u:p@db.example.com/x") is not None
    assert resolve_ssl_context("postgres://u:p@db.example.com/x?sslmode=disable") is None
    assert resolve_ssl_context("postgres://u:p@localhost/x") is None
    assert resolve_ssl_context("postgres://u:p@127.0.0.1:5432/x") is None
    assert resolve_ssl_context("postgres://u:p@[::1]:5432/x") is None
    assert resolve_ssl_context("postgres://u@/x?host=/var/run/postgresql") is None
    assert resolve_ssl_context("postgres://u:p@localhost/x?sslmode=require") is not None


# ---------------------------------------------------------------------------
# cli bits
# ---------------------------------------------------------------------------


def test_try_gh_token_requires_success(monkeypatch):
    from memmix import cli

    class Res:
        def __init__(self, rc, out):
            self.returncode, self.stdout = rc, out

    monkeypatch.setattr(cli.subprocess, "run", lambda *a, **k: Res(1, "error text\n"))
    assert cli._try_gh_token() is None
    monkeypatch.setattr(cli.subprocess, "run", lambda *a, **k: Res(0, "  \n"))
    assert cli._try_gh_token() is None
    monkeypatch.setattr(cli.subprocess, "run", lambda *a, **k: Res(0, "gho_token\n"))
    assert cli._try_gh_token() == "gho_token"

    def boom(*a, **k):
        raise FileNotFoundError("gh")

    monkeypatch.setattr(cli.subprocess, "run", boom)
    assert cli._try_gh_token() is None


def test_watch_coalesces_changes_during_sync():
    from memmix.cli import CoalescingRunner, is_watched_path

    started = threading.Event()
    release = threading.Event()
    runs: list[int] = []

    def fn():
        runs.append(1)
        if len(runs) == 1:
            started.set()
            release.wait(5)

    r = CoalescingRunner(fn)
    t = threading.Thread(target=r.trigger)
    t.start()
    assert started.wait(5)
    r.trigger()  # arrives mid-sync -> pending
    r.trigger()  # still only one extra run
    release.set()
    t.join(5)
    assert len(runs) == 2
    r.trigger()
    assert len(runs) == 3

    class Ev:
        def __init__(self, src, dest=""):
            self.src_path, self.dest_path, self.is_directory = src, dest, False

    assert is_watched_path(Ev("/x/session-1.json"))
    assert is_watched_path(Ev("/x/state.vscdb"))
    assert is_watched_path(Ev("/x/a.jsonl"))
    assert is_watched_path(Ev("/x/tmp123", "/x/a.jsonl"))
    assert not is_watched_path(Ev("/x/a.txt"))


def test_open_http_url_validation(monkeypatch):
    from memmix import opener

    opened: list = []
    monkeypatch.setattr(opener.sys, "platform", "linux")
    monkeypatch.setattr(opener.webbrowser, "open", lambda url: opened.append(url) or True)
    assert opener.open_http_url("javascript:alert(1)") is False
    assert opener.open_http_url("file:///etc/passwd") is False
    assert opener.open_http_url("https://example.com/x?a=1&b=2") is True
    assert opened == ["https://example.com/x?a=1&b=2"]

    popen: list = []
    monkeypatch.setattr(opener.sys, "platform", "win32")
    monkeypatch.setattr(opener.subprocess, "Popen", lambda args, **kw: popen.append(args))
    assert opener.open_http_url("https://example.com/a&calc") is True
    assert popen == [["rundll32", "url.dll,FileProtocolHandler", "https://example.com/a&calc"]]
    assert opener.open_http_url("calc.exe") is False


def test_cli_help_runs():
    import subprocess

    res = subprocess.run([sys.executable, "-m", "memmix", "--help"], capture_output=True, text=True)
    assert res.returncode == 0
    assert "serve" in res.stdout


def test_json_secret_redaction_keeps_quotes_valid_json():
    import json as _json

    from memmix.redact import redact_secrets

    out = redact_secrets('{"api_key": "' + "abc123" + "def456ghi789" + '"}')
    assert _json.loads(out) == {"api_key": "[REDACTED:SECRET]"}


def test_inline_upper_case_secret_assignments_mid_line():
    from memmix.redact import redact_secrets

    assert redact_secrets("run `export OPENAI_KEY=zzzz9999yyyy8888` then") == "run `export OPENAI_KEY=[REDACTED:ENV_SECRET]` then"
    assert redact_secrets("set DB_PASSWORD=hunter2hunter2 in .env") == "set DB_PASSWORD=[REDACTED:ENV_SECRET] in .env"
    assert redact_secrets("MAX_TOKENS=4096 and TOKEN_LIMIT=20000000") == "MAX_TOKENS=4096 and TOKEN_LIMIT=20000000"


def test_redaction_stays_fast_on_long_pathological_words():
    import time

    from memmix.redact import redact_secrets

    for w in ["KEY" * 70000, "KEY_" * 30000 + "=", "a." * 100000 + ":", "apikey" * 40000 + ":"]:
        t = time.time()
        redact_secrets(w)
        assert time.time() - t < 2.0, w[:12]


def test_redacts_flags_quoted_assignments_and_http_urls():
    from memmix.redact import redact_secrets

    v = "".join(["Ab3dEf6h", "Ij9kLm2n"])
    for s in [f"--password {v}", f"--token={v}", f'const apiKey = "{v}";', f"https://u:{v}@github.com/x.git"]:
        assert v not in redact_secrets(s), s


def test_redaction_leaves_code_references_alone():
    from memmix.redact import redact_secrets

    code = "\n".join(
        [
            "token = getToken(request)",
            "apiKey: config.apiKey,",
            "secret: process.env.SECRET",
            "--password <your-password>",
            "--token $GITHUB_TOKEN",
            "https://user:${TOKEN}@github.com/x.git",
        ]
    )
    assert redact_secrets(code) == code


def test_vault_key_with_newline_bytes_is_written_unchanged(env_home, monkeypatch):
    from memmix import credentials

    monkeypatch.setattr(credentials.os, "urandom", lambda n: b"\n" * n)
    assert credentials._load_vault_key() == b"\n" * 32
    assert credentials._load_vault_key(create=False) == b"\n" * 32
