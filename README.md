# Memmix

**One home for all your AI coding conversations.**

Memmix collects conversations from AI coding tools across all your laptops and accounts, redacts sensitive secrets locally, normalizes them into one schema, and syncs them to **your own storage**—a private GitHub repository, your own MongoDB/PostgreSQL database, or both.

> **Your conversations, your storage, your control.** Memmix never hosts your chats or stores your database credentials on a third-party platform.

---

## Supported Providers

| Provider | Local Storage Path |
| --- | --- |
| **Antigravity** | `~/.gemini/antigravity/brain/<session-id>/.system_generated/logs/transcript.jsonl` |
| **Claude Code** | `~/.claude/projects/<encoded-project>/<session-id>.jsonl` |
| **OpenAI Codex** | `~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl` |

*(Planned: Cursor, Gemini CLI, Aider, Continue)*

---

## Quick Start

### 1. Install & Initialize the CLI

```bash
npm install -g memmix
memmix init
```

The interactive wizard detects your installed AI tools, asks for per-provider account labels (e.g. `google-personal` vs `google-work`), lets you choose your storage destination (`GitHub`, `MongoDB`, `PostgreSQL / Supabase / Neon`, or `GitHub + Database`), and stores secrets in your OS credential store (Windows DPAPI / macOS Keychain / Linux Secret Service).

### 2. Sync Your Conversations

```bash
memmix sync        # Incremental sync (skips unchanged sessions)
memmix watch       # Continuous background file watcher
```

### 3. Open the Next.js Web Dashboard

```bash
pnpm install
pnpm build:packages
pnpm dev:web
```

Open `http://localhost:3456`:
- **Authenticated Accounts + Admin Dashboard (`/admin`)**: Sign in via Email/Password or GitHub OAuth; admins can track total users, active sessions, connector breakdown, and security audit logs.
- **GitHub / MongoDB / PostgreSQL Connectors**: Saved connectors are encrypted per-record with HKDF-SHA256 + AES-256-GCM.
- **Local Live Mode**: Preview local Antigravity, Claude Code, and Codex logs directly on localhost.

---

## CLI Commands

| Command | Purpose |
| --- | --- |
| `memmix init` | Interactive first-time setup wizard (`--storage github\|mongodb\|postgres\|github+mongodb\|github+postgres`) |
| `memmix scan` | Discover local chats across Antigravity, Claude Code, and Codex |
| `memmix sync` | Sync new and updated conversations (`--full`, `--dry-run`, `--provider`) |
| `memmix watch` | Continuously watch provider directories and sync updates |
| `memmix status` | Show device ID, credential backend, and sync state |
| `memmix providers` | List detected AI tools and session counts |
| `memmix config` | View or update `~/.memmix/config.json` (`--device`, `--account`, `--redact`, `--reset`) |
| `memmix doctor` | Diagnose Node, Git, providers, credentials, and storage connectivity |
| `memmix export` | Export local conversations as Markdown or JSON (`--format md\|json --out ./memmix-export`) |
| `memmix handoff` | Copy & continue a chat from one provider (e.g. Antigravity) inside another (e.g. Claude Code / Codex) |
| `memmix contact` | Show maintainer GitHub and email contact information |
| `memmix help` | Display help for any command |

### Cross-Provider Chat Handoff (`handoff` / `continue`)

Started debugging in Antigravity or Gemini and want to continue the exact same thread in Claude Code or OpenAI Codex (or vice versa)?

```bash
memmix handoff --from antigravity --to claude-code
# or jump straight into resuming it:
memmix handoff --session <id-or-title> --to claude-code --launch
```

`memmix handoff` (alias `memmix continue`) converts the conversation into a valid target session file (`claude --resume <uuid>` for Claude Code, `codex resume <uuid>` for Codex, or `.memmix-handoff.md` + clipboard prompt for Antigravity).

---

## Python Package (`packages/python`)

Memmix also ships a full-parity Python package using the exact same `~/.memmix/` config/state, OS credential store, GitHub layout, and MongoDB/PostgreSQL schemas:

```bash
pip install -e packages/python
memmix-py --help
# or:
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
│   │   └── codex/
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
