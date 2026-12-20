# memmix

[![PyPI version](https://img.shields.io/pypi/v/memmix?color=3775a9&label=pypi)](https://pypi.org/project/memmix/)
[![npm version](https://img.shields.io/npm/v/memmix?color=cb3837&label=npm)](https://www.npmjs.com/package/memmix)
[![License: MIT](https://img.shields.io/badge/license-MIT-f59e0b)](LICENSE)

**One home for all your AI coding conversations.**

[PyPI (`memmix`)](https://pypi.org/project/memmix/) · [npm (`memmix`)](https://www.npmjs.com/package/memmix) · [Website](https://memmix.raghavsingla.tech) · [Docs](https://memmix.raghavsingla.tech/docs)

`memmix` is a Python CLI that collects conversations from **Antigravity**, **Claude Code**, and **OpenAI Codex** across multiple laptops and accounts, redacts secrets locally, normalizes them into one schema, and syncs them to **your own storage** (private GitHub repo, MongoDB, PostgreSQL/Supabase/Neon, or both).

It also supports **cross-provider chat handoff**—continue a conversation started in Antigravity/Gemini directly inside Claude Code or OpenAI Codex (and vice versa).

---

## Install

```bash
pip install memmix
```

Requires **Python >= 3.10**.

---

## Quick Start

```bash
# 1. Run the interactive 3-step setup wizard
memmix-py init

# 2. Discover local chats across Antigravity, Claude Code, and Codex
memmix-py scan

# 3. Sync new and updated conversations to your configured storage
memmix-py sync

# 4. Launch the 100% local Command Center UI on http://127.0.0.1:4545
memmix-py serve

# 5. (Optional) Watch for live updates in the background
memmix-py watch
```

*(You can also run every command via `python -m memmix <command>`.)*

---

## Supported Providers

| Provider | Local Log Path |
| :--- | :--- |
| **Antigravity** | `~/.gemini/antigravity/brain/<session-id>/.system_generated/logs/transcript.jsonl` |
| **Claude Code** | `~/.claude/projects/<encoded-cwd>/<session-id>.jsonl` |
| **OpenAI Codex** | `~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl` |
| **Cursor** | `~/.cursor/chats/*` & `Cursor/User/workspaceStorage/*/state.vscdb` |
| **Gemini CLI** | `~/.gemini/tmp/*/chats/session-*.json` |
| **GitHub Copilot CLI** | `~/.copilot/session-state/*.jsonl` |
| **ChatGPT / Claude.ai** | Imported via `memmix-py import <file.json\|.zip> --from chatgpt\|claude` |

---

## Storage Destinations

During `memmix-py init`, choose where your chats are stored:
- **Private GitHub Repository**: Conflict-free per-device backup (`devices/<device-id>/<provider>/<session-id>/`) with `session.json`, `messages.jsonl`, `transcript.md`, and `artifacts/`.
- **MongoDB / MongoDB Atlas**: Fast querying and text search in your own database (`sessions` & `messages` collections via `pymongo`).
- **PostgreSQL / Supabase / Neon**: Auto-creates `memmix_sessions` & `memmix_messages` (via pure-Python `pg8000`, with zero native C/DLL build requirements).
- **Both (GitHub + Database)**: Version-controlled Git backup + fast database querying.

---

## Cross-Provider Chat Handoff

Continue a conversation from one AI tool inside another:

```bash
memmix-py handoff --from antigravity --to claude-code
# Or launch the target CLI directly:
memmix-py handoff --from antigravity --to claude-code --launch
```

- `--to claude-code`: Writes a DAG-linked JSONL into `~/.claude/projects/<slug>/<uuid>.jsonl` for `claude --resume <uuid>`.
- `--to codex`: Writes a rollout JSONL into `~/.codex/sessions/YYYY/MM/DD/rollout-...-<uuid>.jsonl` for `codex resume <uuid>`.
- `--to antigravity`: Creates `.memmix-handoff.md` in your workspace and copies the continuation prompt to your clipboard.

---

## All CLI Commands

| Command | Description |
| :--- | :--- |
| `memmix-py init` | Interactive setup wizard (`--storage github\|mongodb\|postgres\|github+mongodb\|github+postgres`) |
| `memmix-py scan` | Discover local chats (`-p provider`, `--json`) |
| `memmix-py sync` | Incremental sync (`-f/--full`, `-p provider`, `--dry-run`) |
| `memmix-py watch` | Continuous file watcher (`-d/--debounce <ms>`) |
| `memmix-py status` | Show device ID, credential backend, and sync state |
| `memmix-py providers` | List detected AI tools and session counts |
| `memmix-py config` | Inspect or update `~/.memmix/config.json` (`--device`, `--account`, `--redact`, `--reset`) |
| `memmix-py doctor` | Diagnose Python, Git, providers, credentials, and storage connectivity |
| `memmix-py export` | Export local chats as Markdown or JSON (`-f md\|json`, `-o <dir>`, `-p provider`) |
| `memmix-py handoff` | Copy & continue a chat across providers (alias: `memmix-py continue`) |
| `memmix-py open` | Open the Memmix web dashboard in your browser (alias: `memmix-py ui`) |
| `memmix-py serve` | Launch the local-first Command Center on `127.0.0.1:4545` with Live SSE, SQLite FTS5 search, Facts, Gallery, Diffs, Settings & Vault verify (alias: `local`) |
| `memmix-py import` | Import ChatGPT or Claude.ai export (`.json`/`.zip`) into your archive |
| `memmix-py vault` | Manage local append-only SHA-256 checksummed vault (`status`, `snapshot`, `verify`) |
| `memmix-py contact` | Show maintainer contact details (`--json`) |
| `memmix-py help` | Display help for any command |

---

## Security & Privacy

- **Local Secret Redaction**: Automatically masks API keys (`sk-...`, `AIza...`, `AKIA...`), GitHub/HF/npm tokens, private keys, DB passwords in URIs, and `.env` secrets before syncing.
- **OS Credential Vault**: Tokens and database URIs are stored via Windows DPAPI, macOS Keychain, Linux Secret Service, or an encrypted local vault—never in plaintext `config.json`.

---

## Maintainer & Links

- **Web Dashboard**: [https://memmix.raghavsingla.tech](https://memmix.raghavsingla.tech)
- **Docs**: [https://memmix.raghavsingla.tech/docs](https://memmix.raghavsingla.tech/docs)
- **Built by**: Raghav Singla ([raghavsingla.tech](https://raghavsingla.tech))
- **Email**: `04raghavsingla28@gmail.com`
- **GitHub**: [RaghavOG](https://github.com/RaghavOG)
