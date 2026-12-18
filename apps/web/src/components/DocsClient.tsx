'use client';

import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Check,
  Copy,
  Database,
  FolderGit2,
  GitBranch,
  Lock,
  Terminal,
} from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { AskAgentBar } from './AskAgentBar';

const COMMANDS = [
  {
    cmd: 'init',
    syntax: 'memmix init [--storage github|mongodb|postgres|github+mongodb|github+postgres]',
    pySyntax: 'memmix-py init [--storage ...]',
    desc: 'Interactive 3-step setup wizard: detect providers, label accounts, pick storage, and save secrets in OS vault.',
    example: 'memmix init',
    pyExample: 'memmix-py init',
  },
  {
    cmd: 'scan',
    syntax: 'memmix scan [-p antigravity|claude-code|codex] [--json]',
    pySyntax: 'memmix-py scan [-p ...] [--json]',
    desc: 'Discover local conversations across Antigravity, Claude Code, and OpenAI Codex with counts and sizes.',
    example: 'memmix scan',
    pyExample: 'memmix-py scan',
  },
  {
    cmd: 'sync',
    syntax: 'memmix sync [-f|--full] [-p provider] [--dry-run]',
    pySyntax: 'memmix-py sync [-f|--full] [-p provider] [--dry-run]',
    desc: 'Incremental sync using ~/.memmix/state.json cursor. Scrubs secrets and uploads only new or updated chats.',
    example: 'memmix sync',
    pyExample: 'memmix-py sync',
  },
  {
    cmd: 'watch',
    syntax: 'memmix watch [-d|--debounce 5000]',
    pySyntax: 'memmix-py watch [-d|--debounce 5000]',
    desc: 'Continuously monitor local provider logs and automatically sync changes after debounce.',
    example: 'memmix watch',
    pyExample: 'memmix-py watch',
  },
  {
    cmd: 'handoff',
    syntax: 'memmix handoff [--from provider] [--to provider] [-s query] [--cwd dir] [-l 80] [--launch] [--include-tools] [--include-thinking]',
    pySyntax: 'memmix-py handoff [--from ...] [--to ...] [-s query] [-l 80] [--launch] [--include-tools] [--include-thinking]',
    desc: 'Compaction-aware cross-provider handoff: extracts latest summary + all user prompts & clean assistant turns (omitting tool/thinking/base64 noise by default). Alias: continue.',
    example: 'memmix handoff --from antigravity --to claude-code --launch',
    pyExample: 'memmix-py handoff --from antigravity --to claude-code --launch',
  },
  {
    cmd: 'providers',
    syntax: 'memmix providers',
    pySyntax: 'memmix-py providers',
    desc: 'List detected AI coding tools, local paths, configured account labels, and session counts.',
    example: 'memmix providers',
    pyExample: 'memmix-py providers',
  },
  {
    cmd: 'status',
    syntax: 'memmix status',
    pySyntax: 'memmix-py status',
    desc: 'Show device ID, credential backend (DPAPI/Keychain/SecretService), last sync time, and tracked file count.',
    example: 'memmix status',
    pyExample: 'memmix-py status',
  },
  {
    cmd: 'config',
    syntax: 'memmix config [--device id] [--dashboard url] [--redact true|false] [--account provider=label] [--reset]',
    pySyntax: 'memmix-py config [--device id] [--dashboard url] [--redact true|false] [--account provider=label] [--reset]',
    desc: 'Inspect or update non-secret settings in ~/.memmix/config.json.',
    example: 'memmix config --account antigravity=work-google',
    pyExample: 'memmix-py config --account antigravity=work-google',
  },
  {
    cmd: 'doctor',
    syntax: 'memmix doctor',
    pySyntax: 'memmix-py doctor',
    desc: 'Diagnose runtime, git/gh CLI, credential vault, detected providers, and live storage connectivity.',
    example: 'memmix doctor',
    pyExample: 'memmix-py doctor',
  },
  {
    cmd: 'export',
    syntax: 'memmix export [-f md|json] [-o ./memmix-export] [-p provider]',
    pySyntax: 'memmix-py export [-f md|json] [-o ./memmix-export] [-p provider]',
    desc: 'Export local conversations directly to Markdown or JSON without needing remote storage.',
    example: 'memmix export --format md --out ./backup-md',
    pyExample: 'memmix-py export --format md --out ./backup-md',
  },
  {
    cmd: 'open',
    syntax: 'memmix open [--url <url>] [--local] [--print-only]',
    pySyntax: 'memmix-py open [--url <url>] [--local] [--print-only]',
    desc: 'Open the Memmix web dashboard in your default browser (aliases: ui, dashboard).',
    example: 'memmix open',
    pyExample: 'memmix-py open',
  },
  {
    cmd: 'serve',
    syntax: 'memmix serve [-p|--port 4545] [--no-open]',
    pySyntax: 'memmix-py serve [-p|--port 4545] [--no-open]',
    desc: 'Launch the local-first Memmix Command Center strictly on 127.0.0.1 with Live SSE, KPI deltas, red/green Diffs, SQLite FTS5 sub-ms search, Facts, Artifact Gallery, Settings, + New Session launcher, and SHA-256 Vault verify (alias: local).',
    example: 'npx memmix serve',
    pyExample: 'memmix-py serve',
  },
  {
    cmd: 'import',
    syntax: 'memmix import <file.json|file.zip> --from chatgpt|claude',
    pySyntax: 'memmix-py import <file.json|file.zip> --from chatgpt|claude',
    desc: 'Import ChatGPT or Claude.ai export archives into ~/.memmix/imports/ so they are redacted, indexed in FTS5, and synced across devices.',
    example: 'memmix import ./chatgpt-export.zip --from chatgpt',
    pyExample: 'memmix-py import ./chatgpt-export.zip --from chatgpt',
  },
  {
    cmd: 'vault',
    syntax: 'memmix vault [status|snapshot|verify]',
    pySyntax: 'memmix-py vault [status|snapshot|verify]',
    desc: 'Manage your local append-only SHA-256 checksummed vault (~/.memmix/vault/) and verify ledger/blob integrity.',
    example: 'memmix vault verify',
    pyExample: 'memmix-py vault verify',
  },
  {
    cmd: 'contact',
    syntax: 'memmix contact [--json]',
    pySyntax: 'memmix-py contact [--json]',
    desc: 'Display maintainer GitHub, repository, and email contact info.',
    example: 'memmix contact',
    pyExample: 'memmix-py contact',
  },
  {
    cmd: 'help',
    syntax: 'memmix help [command]',
    pySyntax: 'memmix-py help [command]',
    desc: 'Display help and flags for any subcommand.',
    example: 'memmix help handoff',
    pyExample: 'memmix-py help handoff',
  },
];

function CopySnippet({ code, label }: { code: string; label?: string }) {
  const [copied, setCopied] = useState(false);

  return (
    <div className="border border-[#1f2733] bg-[#07090c]">
      <div className="flex items-center justify-between border-b border-[#1f2733] bg-[#0d1117] px-3 py-1.5 font-mono text-[11px] text-slate-400">
        <span>{label || 'terminal'}</span>
        <button
          type="button"
          onClick={async () => {
            await navigator.clipboard.writeText(code);
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          }}
          className="flex items-center gap-1 text-slate-400 hover:text-slate-100"
        >
          {copied ? <Check className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3" />}
          <span>{copied ? 'Copied' : 'Copy'}</span>
        </button>
      </div>
      <pre className="overflow-x-auto p-3.5 font-mono text-xs leading-relaxed text-slate-200">{code}</pre>
    </div>
  );
}

export function DocsClient() {
  const [runtime, setRuntime] = useState<'node' | 'python'>('node');

  const quickstartSnippet =
    runtime === 'node'
      ? [
          '# 1. Install the Memmix CLI globally',
          'npm install -g memmix',
          '',
          '# 2. Connect your AI tools + GitHub / MongoDB / PostgreSQL',
          'memmix init',
          '',
          '# 3. Sync your chats and open the dashboard',
          'memmix sync',
          'memmix open',
        ].join('\n')
      : [
          '# 1. Install the Memmix Python CLI',
          'pip install memmix',
          '',
          '# 2. Connect your AI tools + GitHub / MongoDB / PostgreSQL',
          'memmix-py init',
          '',
          '# 3. Sync your chats and open the dashboard',
          'memmix-py sync',
          'memmix-py open',
        ].join('\n');

  return (
    <div className="min-h-screen bg-[#080a0d] text-slate-100">
      <header className="sticky top-0 z-20 border-b border-[#1f2733] bg-[#0b0e12]/95 backdrop-blur-md">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-6 py-3">
          <div className="flex items-center gap-3">
            <Link href="/" className="group flex items-center gap-2.5">
              <div className="flex h-8 w-8 items-center justify-center border border-amber-500/50 bg-amber-500/10 font-mono text-sm font-bold text-amber-400 transition group-hover:border-amber-400">
                M
              </div>
              <span className="text-sm font-bold tracking-tight transition group-hover:text-amber-300">
                MEMMIX DOCS
              </span>
            </Link>
            <span className="hidden border border-[#242c38] bg-[#11161d] px-1.5 py-0.5 font-mono text-[10px] text-slate-400 sm:inline-block">
              by Raghav Singla
            </span>
          </div>

          <div className="flex items-center gap-2.5">
            <a
              href="/llm.txt"
              target="_blank"
              rel="noreferrer"
              className="border border-[#242c38] bg-[#11161d] px-3 py-1.5 font-mono text-xs text-slate-300 hover:border-slate-500"
            >
              llm.txt
            </a>
            <Link
              href="/dashboard"
              className="flex items-center gap-1.5 bg-amber-500 px-3.5 py-1.5 text-xs font-semibold text-black hover:bg-amber-400"
            >
              <span>Open Dashboard</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>
        </div>
      </header>

      <div className="mx-auto grid max-w-6xl gap-10 px-6 py-10 lg:grid-cols-12">
        <aside className="hidden lg:col-span-3 lg:block">
          <div className="sticky top-20 space-y-6 text-xs">
            <div>
              <div className="mb-2 font-mono text-[10px] uppercase tracking-widest text-slate-500">Getting Started</div>
              <nav className="space-y-1.5 text-slate-400">
                <a href="#quickstart" className="block hover:text-amber-300">Quick Start (Node / Python)</a>
                <a href="#agent-prompt" className="block hover:text-amber-300">AI Agent Setup Prompt</a>
                <a href="#providers" className="block hover:text-amber-300">Supported AI Tools</a>
              </nav>
            </div>
            <div>
              <div className="mb-2 font-mono text-[10px] uppercase tracking-widest text-slate-500">CLI Reference</div>
              <nav className="space-y-1.5 text-slate-400">
                <a href="#commands" className="block hover:text-amber-300">All 13 Commands</a>
                <a href="#handoff" className="block hover:text-amber-300">Cross-Provider Handoff</a>
              </nav>
            </div>
            <div>
              <div className="mb-2 font-mono text-[10px] uppercase tracking-widest text-slate-500">Storage &amp; Security</div>
              <nav className="space-y-1.5 text-slate-400">
                <a href="#storage" className="block hover:text-amber-300">GitHub, MongoDB &amp; Postgres</a>
                <a href="#security" className="block hover:text-amber-300">Redaction &amp; Encryption</a>
              </nav>
            </div>
            <Link
              href="/dashboard"
              className="inline-flex items-center gap-1.5 pt-2 font-mono text-xs text-amber-400 hover:underline"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Back to Dashboard
            </Link>
          </div>
        </aside>

        <main className="space-y-12 lg:col-span-9">
          <section id="quickstart" className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <div className="inline-flex items-center gap-1.5 font-mono text-[11px] uppercase tracking-wider text-amber-400">
                  <BookOpen className="h-3.5 w-3.5" />
                  Documentation
                </div>
                <h1 className="mt-1 text-3xl font-bold tracking-tight">Memmix CLI &amp; Dashboard Guide</h1>
                <p className="mt-2 max-w-2xl text-sm text-slate-400">
                  Sync local conversations from Antigravity, Claude Code, and OpenAI Codex across every device into your own storage, then search or hand them off across tools.
                </p>
              </div>

              <div className="inline-flex border border-[#242c38] bg-[#0b0e12] p-1">
                {(['node', 'python'] as const).map((r) => (
                  <button
                    key={r}
                    type="button"
                    onClick={() => setRuntime(r)}
                    className={`px-3 py-1.5 font-mono text-xs transition ${
                      runtime === r ? 'bg-amber-500/15 text-amber-300' : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {r === 'node' ? 'Node.js (npm)' : 'Python (pip)'}
                  </button>
                ))}
              </div>
            </div>

            <CopySnippet
              code={quickstartSnippet}
              label={runtime === 'node' ? 'Node.js >= 20 · Copy-paste ready' : 'Python >= 3.10 · Copy-paste ready'}
            />
          </section>

          <section id="agent-prompt">
            <AskAgentBar
              runtime={runtime}
              onRuntimeChange={setRuntime}
              title="Open in Claude, Cursor, VS Code, Codex, or Antigravity"
            />
          </section>

          <section id="providers" className="space-y-4">
            <h2 className="text-xl font-bold tracking-tight">Supported AI Providers</h2>
            <div className="grid gap-3 md:grid-cols-3">
              <div className="border border-[#1f2733] bg-[#0b0e12] p-4">
                <div className="font-mono text-xs font-semibold text-amber-300">Antigravity</div>
                <p className="mt-1.5 font-mono text-[11px] text-slate-400">
                  ~/.gemini/antigravity/brain/&lt;id&gt;/.system_generated/logs/transcript.jsonl
                </p>
                <p className="mt-2 text-xs text-slate-500">Parses USER_INPUT prompts, CHECKPOINT compactions, PLANNER_RESPONSE replies, thinking, and *.md artifacts.</p>
              </div>
              <div className="border border-[#1f2733] bg-[#0b0e12] p-4">
                <div className="font-mono text-xs font-semibold text-orange-300">Claude Code</div>
                <p className="mt-1.5 font-mono text-[11px] text-slate-400">
                  ~/.claude/projects/&lt;project&gt;/&lt;session&gt;.jsonl
                </p>
                <p className="mt-2 text-xs text-slate-500">Preserves customTitle, compact_boundary / isCompactSummary, separates tool_result blocks, and prevents 30-day log cleanup.</p>
              </div>
              <div className="border border-[#1f2733] bg-[#0b0e12] p-4">
                <div className="font-mono text-xs font-semibold text-emerald-300">OpenAI Codex</div>
                <p className="mt-1.5 font-mono text-[11px] text-slate-400">
                  ~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl
                </p>
                <p className="mt-2 text-xs text-slate-500">Deduplicates event_msg/response_item, filters developer/environment wrappers, and extracts cwd, branch, and token usage.</p>
              </div>
            </div>
          </section>

          <section id="commands" className="space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-xl font-bold tracking-tight">Complete CLI Command Reference</h2>
              <span className="font-mono text-xs text-slate-500">
                Showing {runtime === 'node' ? 'Node.js (`memmix`)' : 'Python (`memmix-py`)'}
              </span>
            </div>

            <div className="divide-y divide-[#1f2733] border border-[#1f2733] bg-[#0b0e12]">
              {COMMANDS.map((item) => (
                <div key={item.cmd} className="space-y-2 p-4">
                  <div className="flex items-center gap-2">
                    <Terminal className="h-3.5 w-3.5 text-amber-400" />
                    <code className="font-mono text-xs font-semibold text-amber-300">
                      {runtime === 'node' ? item.syntax : item.pySyntax}
                    </code>
                  </div>
                  <p className="text-xs text-slate-400">{item.desc}</p>
                  <div className="font-mono text-[11px] text-slate-300">
                    <span className="text-slate-500">$ </span>
                    {runtime === 'node' ? item.example : item.pyExample}
                  </div>
                </div>
              ))}
            </div>
          </section>

          <section id="handoff" className="space-y-3">
            <h2 className="text-xl font-bold tracking-tight">Compaction-Aware Cross-Provider Handoff</h2>
            <p className="text-xs leading-relaxed text-slate-400">
              Continue any session across Antigravity, Claude Code, and OpenAI Codex. Memmix reads compaction summaries (<code className="text-slate-300">isCompactSummary</code>, <code className="text-slate-300">CHECKPOINT</code>), indexes <strong className="text-slate-200">All User Prompts</strong> across the full session, and strips raw tool calls, thinking blocks, and base64 images by default (opt back in with <code className="text-slate-300">--include-tools</code> / <code className="text-slate-300">--include-thinking</code>):
            </p>
            <CopySnippet
              code={
                runtime === 'node'
                  ? 'memmix handoff --from antigravity --to claude-code --launch\nmemmix handoff --from claude-code --to codex --launch\nmemmix handoff --from codex --to antigravity\n# Keep raw tool calls or thinking blocks if needed:\nmemmix handoff --from claude-code --to antigravity --include-tools --include-thinking'
                  : 'memmix-py handoff --from antigravity --to claude-code --launch\nmemmix-py handoff --from claude-code --to codex --launch\nmemmix-py handoff --from codex --to antigravity\n# Keep raw tool calls or thinking blocks if needed:\nmemmix-py handoff --from claude-code --to antigravity --include-tools --include-thinking'
              }
              label="Cross-provider handoff examples"
            />
          </section>

          <section id="storage" className="space-y-4">
            <h2 className="text-xl font-bold tracking-tight">Connecting Storage in the Dashboard</h2>
            <div className="grid gap-4 md:grid-cols-3">
              <div className="border border-[#1f2733] bg-[#0b0e12] p-4 text-xs leading-relaxed text-slate-400">
                <div className="mb-1.5 flex items-center gap-2 font-semibold text-slate-200">
                  <FolderGit2 className="h-4 w-4 text-amber-400" />
                  GitHub Repo (1-Click App or PAT)
                </div>
                Create a private repo (<code className="text-slate-300">gh repo create memmix-backup --private</code>) and sync via CLI. In the dashboard click <strong className="text-slate-200">Connect GitHub</strong> to grant the Memmix GitHub App <strong className="text-slate-200">Contents: Read-only</strong> access to only that repo—or paste a Fine-grained PAT.
              </div>
              <div className="border border-[#1f2733] bg-[#0b0e12] p-4 text-xs leading-relaxed text-slate-400">
                <div className="mb-1.5 flex items-center gap-2 font-semibold text-slate-200">
                  <Database className="h-4 w-4 text-emerald-400" />
                  MongoDB Atlas
                </div>
                Allow <code className="text-slate-300">0.0.0.0/0</code> under Network Access (for Vercel), sync via <code className="text-slate-300">memmix init --storage mongodb</code>, and paste your <code className="text-slate-300">mongodb+srv://...</code> URI.
              </div>
              <div className="border border-[#1f2733] bg-[#0b0e12] p-4 text-xs leading-relaxed text-slate-400">
                <div className="mb-1.5 flex items-center gap-2 font-semibold text-slate-200">
                  <GitBranch className="h-4 w-4 text-sky-400" />
                  PostgreSQL (Neon / Supabase)
                </div>
                Sync via <code className="text-slate-300">memmix init --storage postgres</code> (tables <code className="text-slate-300">memmix_sessions</code> &amp; <code className="text-slate-300">memmix_messages</code> are created automatically) and paste your URI.
              </div>
            </div>
          </section>

          <section id="security" className="border border-[#1f2733] bg-[#0b0e12] p-5 text-xs leading-relaxed text-slate-400">
            <div className="mb-2 flex items-center gap-2 font-semibold text-slate-200">
              <Lock className="h-4 w-4 text-emerald-400" />
              How Memmix Protects Your Data
            </div>
            <ul className="list-inside list-disc space-y-1">
              <li>API keys, GitHub/PyPI/Neon tokens, private keys, and DB URI passwords are redacted locally before sync.</li>
              <li>CLI credentials stay inside your OS credential store (Windows DPAPI, macOS Keychain, Linux Secret Service).</li>
              <li>Dashboard connectors are encrypted per-record with HKDF-SHA256 + AES-256-GCM bound to your user ID.</li>
            </ul>
          </section>

          <footer className="flex flex-wrap items-center justify-between gap-4 border-t border-[#1f2733] pt-6 font-mono text-xs text-slate-500">
            <span>
              Built by{' '}
              <a href="https://raghavsingla.tech" target="_blank" rel="noreferrer" className="text-amber-400 hover:underline">
                Raghav Singla
              </a>
            </span>
            <div className="flex items-center gap-4">
              <a href="https://github.com/RaghavOG" target="_blank" rel="noreferrer" className="hover:text-slate-300">
                GitHub (@RaghavOG)
              </a>
              <a href="mailto:04raghavsingla28@gmail.com" className="hover:text-slate-300">
                04raghavsingla28@gmail.com
              </a>
            </div>
          </footer>
        </main>
      </div>
    </div>
  );
}
