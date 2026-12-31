# Memmix

[![npm version](https://img.shields.io/npm/v/memmix?color=cb3837&label=npm)](https://www.npmjs.com/package/memmix)
[![PyPI version](https://img.shields.io/pypi/v/memmix?color=3775a9&label=pypi)](https://pypi.org/project/memmix/)
[![License: MIT](https://img.shields.io/badge/license-MIT-f59e0b)](LICENSE)

**One home for all your AI coding conversations.**

Memmix collects conversations from AI coding tools across all your laptops and accounts, redacts sensitive secrets locally, indexes them in **persistent SQLite FTS5** for `<1ms` search, archives immutable **SHA-256 checksummed snapshots**, and syncs them to **your own storage**—a private GitHub repository, your own MongoDB/PostgreSQL database, or both.

> **Your conversations, your storage, your control.** Memmix never hosts your chats or stores your database credentials on a third-party platform.
>
> **Packages:** [npm (`memmix`)](https://www.npmjs.com/package/memmix) · [PyPI (`memmix`)](https://pypi.org/project/memmix/)
>
> **Links:** [Website](https://memmix.raghavsingla.tech) · [Docs](https://memmix.raghavsingla.tech/docs) · [Agent setup guide (`/llms.txt`)](https://memmix.raghavsingla.tech/llms.txt)

---

## Supported Providers & Importers (8 Sources)

| Provider | Local Storage Path / Source |
| --- | --- |
| **Antigravity** | `~/.gemini/antigravity/brain/<session-id>/.system_generated/logs/transcript.jsonl` |
| **Claude Code** | `~/.claude/projects/<encoded-project>/<session-id>.jsonl` |
| **OpenAI Codex** | `~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl` |
| **Cursor** | `~/.cursor/chats/*` & `Cursor/User/workspaceStorage/*/state.vscdb` (SQLite) |
| **Gemini CLI** | `~/.gemini/tmp/*/chats/session-*.json` |
| **GitHub Copilot CLI** | `~/.copilot/session-state/*.jsonl` |
| **ChatGPT Web Exports** | `.json` or `.zip` export via `memmix import <file> --from chatgpt` |
| **Claude.ai Web Exports** | `.json` or `.zip` export via `memmix import <file> --from claude` |

---

## Quick Start

### 1. Launch the Local Command Center (`127.0.0.1:4545`)

Zero cloud setup required—run directly with `npx` or after installing globally:

```bash
# Node.js CLI
npx memmix serve        # or: npm install -g memmix && memmix serve

# Python CLI
python -m pip install memmix
python -m memmix serve  # or: memmix-py serve
```

What you get on `http://127.0.0.1:4545` (strictly localhost-only):
- **Live SSE Auto-Refresh (`/api/events`)**: Watches local provider folders and updates the UI as chats change.
- **Pulse Overview**: Live & recent session cards (`waiting for you` / `running` + elapsed span), 6 KPI cards (`Sessions`, `User Prompts`, `Tokens`, `Est. Cost`, `Tool Calls`, `Tool Errors`) with **sparklines** and **period-over-period `%` deltas**, `Est. Spend` (`Model` / `Project` / `Tool`), `Tools` (with red fail share), `Today by Hour`, `Most Active Projects`, and `Needs Attention` alerts.
- **Sessions & Unified Diff Viewer**: Filter by all 8 providers, toggle **Clean View** vs **Raw + Diffs View** (red/green diffs for edit/write/patch tools), expand the latest **Compaction Summary**, jump via **All User Prompts**, send follow-ups to Claude Code sessions, or launch a **`+ New Session`** for Claude Code / Codex.
- **Sub-Millisecond Full-Text Search**: Persistent **SQLite FTS5** index (`~/.memmix/index.db`) with BM25 ranking and snippet extraction across messages, tool names, and error traces.
- **Facts & Fixes**: Automatically extracts bug fixes/decisions, compaction notes, and working shell commands linked to their source sessions.
- **Artifact Gallery**: Previews local image screenshots and Markdown artifacts safely from provider directories.
- **Vault, Integrity & Web Import**: Verify SHA-256 vault checksums, trigger incremental syncs, or upload ChatGPT/Claude.ai `.json`/`.zip` exports right from the browser.
- **Settings**, **`Ctrl+K` / `Cmd+K` Command Palette**, and **Light / Dark Theme Toggle**.

### 2. Sync Across Laptops to Your Own Storage

```bash
memmix init        # Interactive wizard: pick providers, labels, device ID & storage
memmix sync        # Incremental sync (skips unchanged sessions, updates SHA-256 vault)
memmix watch       # Continuous background file watcher
```

Supported destinations: **Private GitHub Repo**, **MongoDB / MongoDB Atlas**, **PostgreSQL / Supabase / Neon**, or **Both (`github+mongodb` / `github+postgres`)**. Secrets and DB URIs are stored in your OS credential store (Windows DPAPI / macOS Keychain / Linux Secret Service).

### 3. Open the Hosted or Local Next.js Web Dashboard

```bash
pnpm install
pnpm build:packages
pnpm dev:web
```

- **Auth & Admin Dashboard (`/admin`)**: Email/Password (`scrypt`) or GitHub OAuth login; protected `/dashboard` and `/admin` routes.
- **Zero-Trust Connectors**: 1-click Read-Only **GitHub App**, Fine-grained PAT, MongoDB, or PostgreSQL URIs encrypted per-record with **HKDF-SHA256 + AES-256-GCM**.
- **Hosted Version**: https://memmix.raghavsingla.tech/dashboard (run `memmix open`).

---

## Personal knowledge base (MCP)

Let Claude Code, Codex, Cursor and other agents search your past conversations, projects, notes,
GitHub repositories and approved decisions, on your machine or from a server you run.
See [docs/knowledge.md](docs/knowledge.md).

---

## Local Security & Integrity

- **Secret Redaction Before Sync/Import**: Masks API keys (`sk-`, `ghp_`, `github_pat_`, `AIza`, `AKIA`, `hf_`, `npm_`, `pypi-`, `npg_`, `sbp_`), Stripe keys, JWTs, `x-api-key` headers, DB URI passwords, Bearer tokens, private keys, and `.env`/JSON/YAML secrets (including inside tool-call inputs) locally before leaving your laptop.
- **Append-Only SHA-256 Vault (`~/.memmix/vault/`)**: Mirrors immutable content-addressed JSON blobs (`blobs/<sha256>.json`) and a chained-hash ledger (`ledger.jsonl`), protecting against auto-purge (e.g., Claude Code's ~30-day transcript cleanup). Verify anytime with `memmix vault verify`.
- **Persistent SQLite FTS5 Index (`~/.memmix/index.db`)**: Incremental `contentHash`-keyed indexing in WAL mode (via built-in `node:sqlite` in Node 22.5+/24 with in-memory fallback, and built-in `sqlite3` in Python).

---

## All CLI Commands (Node `memmix` & Python `memmix-py`)

| Command | Purpose |
| --- | --- |
| `memmix serve` | Launch the local-first Command Center on `127.0.0.1:4545` (alias: `local`). Its API only answers the page it serves (per-launch token, localhost Host and same-origin checks) |
| `memmix init` | Interactive setup wizard (`--storage github\|mongodb\|postgres\|github+mongodb\|github+postgres`) |
| `memmix scan` | Discover local chats across all detected providers (`-p provider`, `--json`) |
| `memmix sync` | Sync new and updated conversations (`--full`, `--dry-run`, `--provider`) |
| `memmix watch` | Continuously watch provider directories and sync updates |
| `memmix handoff` | Copy & continue a chat across providers (alias: `continue`, `--launch`) |
| `memmix import` | Import ChatGPT or Claude.ai export (`.json` or `.zip`) into `~/.memmix/imports/` |
| `memmix vault` | Manage local append-only SHA-256 vault (`status`, `snapshot`, `verify`) |
| `memmix export` | Export local conversations as Markdown or JSON (`--format md\|json --out ./memmix-export`) |
| `memmix providers` | List detected AI tools, paths, account labels, and session counts |
| `memmix status` | Show device ID, credential backend, and sync state |
| `memmix config` | View or update `~/.memmix/config.json` (`--device`, `--account`, `--redact`, `--reset`) |
| `memmix doctor` | Diagnose runtime, Git, providers, credentials, and storage connectivity |
| `memmix open` | Open the Memmix web dashboard (aliases: `ui`, `dashboard`) |
| `memmix contact` | Show maintainer GitHub and email contact information |
| `memmix help` | Display help for any command |

### Cross-Provider Chat Handoff (`handoff` / `continue`)

Started debugging in Antigravity or Gemini and want to continue the exact same thread in Claude Code or OpenAI Codex (or vice versa)?

```bash
memmix handoff --from antigravity --to claude-code
# or jump straight into resuming it:
memmix handoff --session <id-or-title> --to claude-code --launch
```

`memmix handoff` preserves the latest compaction summary plus all user prompts and clean assistant replies (stripping tool/thinking noise by default; pass `--include-tools` or `--include-thinking` if needed) and writes a valid resumable session file (`claude --resume <uuid>`, `codex resume <uuid>`, or `.memmix-handoff.md` + clipboard prompt for Antigravity).

---

## Python Package (`packages/python`)

Memmix ships a full-parity Python package using the exact same `~/.memmix/` config, state, vault, FTS5 index, OS credential store, GitHub layout, and MongoDB/PostgreSQL schemas:

```bash
python -m pip install memmix
memmix-py --help
# or (especially on Windows if .exe shims are blocked):
python -m memmix --help
```

---

## Repository Backup Layout (Conflict-Free Multi-Device)

```text
memmix-backup/
├── devices/
│   ├── laptop-home/
│   │   ├── antigravity/<session-id>/
│   │   │   ├── session.json
│   │   │   ├── messages.jsonl
│   │   │   ├── transcript.md
│   │   │   └── artifacts/
│   │   ├── claude-code/
│   │   ├── codex/
│   │   ├── cursor/
│   │   ├── gemini-cli/
│   │   └── copilot-cli/
│   └── laptop-office/
├── index/
│   └── devices/
│       ├── laptop-home.json
│       └── laptop-office.json
└── README.md
```

Each laptop writes only to its own `devices/<device-id>/` and `index/devices/<device-id>.json`, preventing merge conflicts across devices.

---

## Publishing Packages

### Publish Node CLI (`memmix`) to npm
```bash
pnpm --filter @memmix/core build
pnpm --filter memmix build
cd packages/cli
pnpm publish --no-git-checks --access public
```
*(Use `pnpm publish` rather than `npm publish` so `workspace:*` devDependencies are stripped cleanly.)*

### Publish Python CLI (`memmix`) to PyPI
```bash
python -m pip install build twine
cd packages/python
python -m build
python -m twine upload dist/*
```

---

## License

MIT — built by [Raghav Singla](https://raghavsingla.tech) ([GitHub](https://github.com/RaghavOG)).
