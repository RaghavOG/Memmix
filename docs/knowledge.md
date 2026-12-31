# Personal knowledge base (MCP)

One searchable store of your AI conversations, local projects, notes, GitHub repositories and
approved decisions, which Claude Code, Codex, Cursor and other MCP clients can read.

Needs Node.js 22.13 or newer. It is part of the Node CLI only (not `memmix-py`). Until it is
released to npm, run it from a checkout: `pnpm install`, `pnpm build:packages`, then use
`pnpm cli` wherever this page says `memmix`.

## Set up on your machine

```sh
memmix knowledge add D:/code                      # a folder of projects (or one project)
memmix knowledge add D:/work --local-only         # indexed here, never pushed to a server
memmix knowledge add D:/notes --notes             # Markdown or an Obsidian vault
memmix knowledge github --limit 50                # optional: your own repositories
memmix knowledge index
memmix knowledge connect                          # prints the setup lines for each client
```

Conversations from the providers Memmix already reads are included automatically.

GitHub uses the token stored by Memmix, `GITHUB_TOKEN`, or your `gh` login. It reads repository
descriptions, READMEs and open issues and pull requests. `--include-orgs` adds organisation and
collaborator repositories. Code is indexed from your local folders, not from GitHub.

While an agent is connected over stdio, the index refreshes itself about every ten minutes.

## What an agent gets

| Tool | Use |
| --- | --- |
| `get_project_context` | What a project is, recent commits, open issues, approved decisions, where the last conversations ended |
| `search_knowledge` | Full-text search over everything, optionally by kind or project |
| `get_document` | Read one conversation, file or note |
| `list_projects`, `recent_activity` | Orientation |
| `remember` | Propose a memory (always pending) |
| `list_memories` | Approved, or pending and labelled unconfirmed |

To make agents use it without being asked, add a line to your `CLAUDE.md` or `AGENTS.md`:
"At the start of a task call the memmix `get_project_context` tool; record decisions and fixes
with `remember`."

## Memory and approval

Memmix suggests memories from your conversations (simple pattern matching, so expect misses and
some noise), and agents can propose them with `remember`. None counts until you approve it:

```sh
memmix knowledge memory review
```

or use the **Knowledge** page of `memmix serve`. There is no MCP tool for approving. This stops
a connected agent from approving its own suggestions; it is not a barrier against an agent that
has a shell on your machine.

## A server you can reach from elsewhere

The server holds a copy that your machines push to it. Create two different random tokens (at
least 24 characters each): the **agent** token reads and proposes, the **admin** token pushes and
approves. Give agents only the agent token.

On the server, from a checkout, with `MEMMIX_KNOWLEDGE_TOKEN`, `MEMMIX_ADMIN_TOKEN` and
`MEMMIX_DOMAIN` set in the environment:

```sh
docker compose -f deploy/knowledge/docker-compose.yml --profile https up -d --build
```

Then, on each machine, with `MEMMIX_ADMIN_TOKEN` set for the first push (it is stored securely
after that):

```sh
memmix knowledge push --url https://knowledge.example.com
memmix knowledge connect --url https://knowledge.example.com
memmix knowledge memory review --remote            # approve what remote agents proposed
```

Push is manual; schedule it if you want it regular. Without Docker, run
`memmix mcp --http --port 4546` behind any HTTPS reverse proxy.

## Privacy

- Secret files (`.env`, keys, credential files) are skipped, git-ignored files are skipped, and
  text is run through the redactor. Redaction is pattern-based and can miss things.
- `--local-only` folders, the conversations held in them, and everything else belonging to the
  same project are never pushed. Marking a folder later removes it from the server at the next push.
- A conversation about work material that you held in some other folder is **not** recognised as
  private. Check what your employer allows before pushing to a server you run.
- The database is not encrypted, here (`~/.memmix/knowledge.db`) or on the server.

## Not built yet

Azure DevOps and Notion connectors (export Notion as Markdown and add it with `--notes`),
semantic search with embeddings, a code symbol or dependency graph, and OAuth. The server uses
bearer tokens, so web connectors that require OAuth cannot use it.
