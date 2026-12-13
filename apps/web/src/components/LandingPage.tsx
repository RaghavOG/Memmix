'use client';

import {
  ArrowRight,
  ArrowUpRight,
  Check,
  Copy,
  Database,
  FolderGit2,
  GitBranch,
  KeyRound,
  Lock,
  ShieldCheck,
  Sparkles,
  Terminal,
} from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';

type TabKey = 'node' | 'python' | 'handoff';

const CODE_TABS: Record<TabKey, { label: string; lines: string[] }> = {
  node: {
    label: 'Node.js CLI',
    lines: [
      'npm install -g memmix',
      'memmix init          # Pick providers, device ID & GitHub/Mongo/Postgres',
      'memmix sync          # Redact secrets & sync changed sessions only',
      'memmix watch         # Continuous background sync across laptops',
    ],
  },
  python: {
    label: 'Python CLI',
    lines: [
      'pip install memmix',
      'memmix-py init       # Same ~/.memmix vault & OS credential store',
      'memmix-py sync       # Pure-Python pg8000 + pymongo + Git sync',
      'memmix-py doctor     # Verify providers, git & DB connectivity',
    ],
  },
  handoff: {
    label: 'Cross-Agent Handoff',
    lines: [
      '# Started debugging in Antigravity/Gemini? Continue in Claude Code:',
      'memmix handoff --from antigravity --to claude-code --launch',
      '',
      '# Or move a Claude Code session into OpenAI Codex:',
      'memmix handoff --from claude-code --to codex --launch',
    ],
  },
};

const FAQS = [
  {
    q: 'How does Memmix sync Antigravity, Claude Code, and OpenAI Codex across multiple laptops?',
    a: 'Memmix reads each tool’s local append-only JSONL logs (~/.gemini/antigravity, ~/.claude/projects, ~/.codex/sessions), tags sessions with your device ID and account label, and syncs incrementally by file cursor to your private GitHub repo, MongoDB, or PostgreSQL database.',
  },
  {
    q: 'Does Memmix prevent Claude Code from deleting chats after 30 days?',
    a: 'Yes. Claude Code purges local transcripts after 30 days by default. Syncing with Memmix archives every turn, tool call, and branch into your GitHub repo or database permanently.',
  },
  {
    q: 'Can I continue an Antigravity or Gemini chat inside Claude Code or Codex?',
    a: 'Yes. Run `memmix handoff --from antigravity --to claude-code --launch` (or `--to codex`). Memmix writes a valid DAG-linked Claude Code JSONL or Codex rollout file and resumes it directly.',
  },
  {
    q: 'How are my API keys and database credentials protected?',
    a: 'Before any transcript leaves your machine, Memmix redacts API keys, GitHub/PyPI/Neon tokens, private keys, and DB URI passwords. Dashboard storage credentials are encrypted per-record using HKDF-SHA256 + AES-256-GCM bound to your user ID.',
  },
];

const LANDING_JSON_LD = {
  '@context': 'https://schema.org',
  '@graph': [
    {
      '@type': 'WebSite',
      name: 'Memmix',
      url: 'https://memmix.raghavsingla.tech',
      description: 'Unified archive and cross-provider handoff hub for AI coding conversations.',
      author: {
        '@type': 'Person',
        name: 'Raghav Singla',
        url: 'https://raghavsingla.tech',
        sameAs: ['https://github.com/RaghavOG'],
      },
    },
    {
      '@type': 'SoftwareApplication',
      name: 'Memmix',
      applicationCategory: 'DeveloperApplication',
      operatingSystem: 'Windows, macOS, Linux',
      url: 'https://memmix.raghavsingla.tech',
      softwareVersion: '0.1.2',
      offers: {
        '@type': 'Offer',
        price: '0',
        priceCurrency: 'USD',
      },
      author: {
        '@type': 'Person',
        name: 'Raghav Singla',
        url: 'https://raghavsingla.tech',
      },
    },
    {
      '@type': 'FAQPage',
      mainEntity: FAQS.map((f) => ({
        '@type': 'Question',
        name: f.q,
        acceptedAnswer: {
          '@type': 'Answer',
          text: f.a,
        },
      })),
    },
  ],
};

export function LandingPage({
  platformDbConfigured,
  isSignedIn = false,
}: {
  platformDbConfigured: boolean;
  isSignedIn?: boolean;
}) {
  const [activeTab, setActiveTab] = useState<TabKey>('node');
  const [copiedCmd, setCopiedCmd] = useState(false);
  const [copiedLlm, setCopiedLlm] = useState(false);

  async function copyCommands() {
    await navigator.clipboard.writeText(CODE_TABS[activeTab].lines.join('\n'));
    setCopiedCmd(true);
    setTimeout(() => setCopiedCmd(false), 1500);
  }

  async function copyLlmsUrl() {
    const url = `${window.location.origin}/llm.txt`;
    await navigator.clipboard.writeText(
      `Read ${url} and help me set up Memmix to sync my AI coding chats.`
    );
    setCopiedLlm(true);
    setTimeout(() => setCopiedLlm(false), 1800);
  }

  return (
    <div className="min-h-screen bg-[#080a0d] text-slate-100">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(LANDING_JSON_LD) }}
      />
      {/* Subtle architectural grid backdrop */}
      <div
        className="pointer-events-none fixed inset-0 opacity-[0.035]"
        style={{
          backgroundImage:
            'linear-gradient(to right, #94a3b8 1px, transparent 1px), linear-gradient(to bottom, #94a3b8 1px, transparent 1px)',
          backgroundSize: '48px 48px',
        }}
      />

      {/* Top Navigation */}
      <header className="relative z-10 border-b border-[#1a222d] bg-[#080a0d]/90 backdrop-blur-md">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-6 py-3.5">
          <Link href="/" className="group flex items-center gap-3">
            <div className="flex h-8 w-8 items-center justify-center border border-amber-500/50 bg-amber-500/10 font-mono text-sm font-bold text-amber-400 transition group-hover:border-amber-400">
              M
            </div>
            <span className="text-sm font-bold tracking-tight transition group-hover:text-amber-300">MEMMIX</span>
            <span className="hidden border border-[#242c38] bg-[#11161d] px-1.5 py-0.5 font-mono text-[10px] text-slate-400 sm:inline-block">
              by Raghav Singla
            </span>
          </Link>

          <nav className="flex items-center gap-2.5">
            <Link
              href="/docs"
              className="border border-[#1f2733] bg-[#0e1319] px-3 py-1.5 font-mono text-xs text-slate-300 transition hover:border-amber-500/50"
            >
              Docs
            </Link>
            <a
              href="/llm.txt"
              target="_blank"
              rel="noreferrer"
              className="hidden border border-[#1f2733] bg-[#0e1319] px-3 py-1.5 font-mono text-xs text-slate-300 transition hover:border-slate-500 sm:inline-flex sm:items-center sm:gap-1"
            >
              llm.txt
              <ArrowUpRight className="h-3 w-3 text-slate-500" />
            </a>
            <Link
              href="/dashboard"
              className="border border-[#1f2733] bg-[#0e1319] px-3 py-1.5 font-mono text-xs text-slate-200 transition hover:border-amber-500/50"
            >
              Dashboard
            </Link>
            <Link
              href={isSignedIn || !platformDbConfigured ? '/dashboard' : '/login'}
              className="flex items-center gap-1.5 bg-amber-500 px-3.5 py-1.5 text-xs font-semibold text-black transition hover:bg-amber-400"
            >
              <span>{isSignedIn ? 'Open Dashboard' : platformDbConfigured ? 'Sign In' : 'Open App'}</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </nav>
        </div>
      </header>

      <main className="relative z-10 mx-auto max-w-6xl px-6 py-14 sm:py-20">
        {/* Hero */}
        <section className="grid gap-10 lg:grid-cols-12 lg:items-center">
          <div className="space-y-6 lg:col-span-7">
            <div className="inline-flex items-center gap-2 border border-amber-500/30 bg-amber-500/10 px-3 py-1 font-mono text-[11px] text-amber-300">
              <Sparkles className="h-3.5 w-3.5" />
              <span>Antigravity · Claude Code · OpenAI Codex</span>
            </div>

            <h1 className="text-4xl font-bold tracking-tight text-slate-50 sm:text-5xl lg:leading-[1.08]">
              One home for all your{' '}
              <span className="text-amber-400">AI coding conversations.</span>
            </h1>

            <p className="max-w-xl text-sm leading-relaxed text-slate-400 sm:text-base">
              Your chats are scattered across laptops, accounts, and tools—and tools like Claude Code purge local logs after 30 days. Memmix scrubs secrets locally, syncs incrementally to <strong className="text-slate-200">your own GitHub repo, MongoDB, or PostgreSQL</strong>, and lets you hand off a chat from one agent to another.
            </p>

            <div className="flex flex-wrap items-center gap-3 pt-1">
              <Link
                href={isSignedIn || !platformDbConfigured ? '/dashboard' : '/login'}
                className="flex items-center gap-2 bg-amber-500 px-5 py-2.5 text-xs font-semibold text-black transition hover:bg-amber-400"
              >
                <span>
                  {isSignedIn ? 'Open Dashboard' : platformDbConfigured ? 'Sign In & Connect Storage' : 'Launch Dashboard'}
                </span>
                <ArrowRight className="h-4 w-4" />
              </Link>

              <button
                type="button"
                onClick={copyLlmsUrl}
                className="flex items-center gap-2 border border-[#242c38] bg-[#0f1318] px-4 py-2.5 font-mono text-xs text-slate-200 transition hover:border-amber-500/50"
              >
                {copiedLlm ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5 text-amber-400" />}
                <span>{copiedLlm ? 'Copied Agent Prompt!' : 'Copy /llm.txt Prompt for Your Agent'}</span>
              </button>
            </div>
          </div>

          {/* Interactive Terminal Panel */}
          <div className="border border-[#1f2733] bg-[#0b0e12] shadow-2xl lg:col-span-5">
            <div className="flex items-center justify-between border-b border-[#1f2733] bg-[#0e1319] px-3 py-2">
              <div className="flex gap-1">
                {(Object.keys(CODE_TABS) as TabKey[]).map((key) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setActiveTab(key)}
                    className={`px-2.5 py-1 font-mono text-[11px] transition ${
                      activeTab === key
                        ? 'bg-amber-500/15 text-amber-300'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {CODE_TABS[key].label}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={copyCommands}
                className="flex items-center gap-1 px-2 py-1 font-mono text-[11px] text-slate-400 hover:text-slate-100"
              >
                {copiedCmd ? <Check className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3" />}
                <span>{copiedCmd ? 'Copied' : 'Copy'}</span>
              </button>
            </div>
            <pre className="overflow-x-auto p-4 font-mono text-xs leading-6 text-slate-200">
              {CODE_TABS[activeTab].lines.map((line, i) => (
                <div key={i} className={line.startsWith('#') ? 'text-slate-500' : 'text-slate-200'}>
                  {line ? (line.startsWith('#') ? line : `$ ${line}`) : '\u00A0'}
                </div>
              ))}
            </pre>
            <div className="flex items-center justify-between border-t border-[#1f2733] bg-[#080a0d] px-4 py-2 font-mono text-[10px] text-slate-500">
              <span>npm i -g memmix · pip install memmix</span>
              <span className="text-emerald-400">● 100% local redaction</span>
            </div>
          </div>
        </section>

        {/* 3-Step Setup Guide */}
        <section className="mt-20 border-t border-[#1a222d] pt-14">
          <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
            <div>
              <div className="font-mono text-[11px] uppercase tracking-widest text-amber-400">
                How It Works · 3 Minutes
              </div>
              <h2 className="mt-1 text-2xl font-bold tracking-tight text-slate-100">
                Sync every laptop into one searchable archive
              </h2>
            </div>
            <Link href="/dashboard" className="font-mono text-xs text-amber-300 hover:underline">
              Already synced? Open Dashboard →
            </Link>
          </div>

          <div className="grid gap-4 md:grid-cols-3">
            <div className="border border-[#1f2733] bg-[#0b0e12] p-5">
              <div className="mb-3 flex items-center justify-between">
                <span className="font-mono text-xs font-bold text-amber-400">STEP 01</span>
                <Terminal className="h-4 w-4 text-slate-500" />
              </div>
              <h3 className="text-sm font-semibold text-slate-100">Install & Initialize CLI</h3>
              <p className="mt-2 text-xs leading-relaxed text-slate-400">
                Install <code className="text-amber-300">npm i -g memmix</code> (or <code className="text-amber-300">pip install memmix</code>) on each laptop and run <code className="text-slate-200">memmix init</code>. Label each device (<code className="text-slate-300">dell-home</code>, <code className="text-slate-300">mac-work</code>) and account.
              </p>
            </div>

            <div className="border border-[#1f2733] bg-[#0b0e12] p-5">
              <div className="mb-3 flex items-center justify-between">
                <span className="font-mono text-xs font-bold text-emerald-400">STEP 02</span>
                <FolderGit2 className="h-4 w-4 text-slate-500" />
              </div>
              <h3 className="text-sm font-semibold text-slate-100">Pick Your Own Storage</h3>
              <p className="mt-2 text-xs leading-relaxed text-slate-400">
                Store versioned Markdown + JSONL in a <strong className="text-slate-200">private GitHub repo</strong>, query fast in <strong className="text-slate-200">MongoDB / PostgreSQL</strong>, or sync to both. Only changed chats are uploaded.
              </p>
            </div>

            <div className="border border-[#1f2733] bg-[#0b0e12] p-5">
              <div className="mb-3 flex items-center justify-between">
                <span className="font-mono text-xs font-bold text-sky-400">STEP 03</span>
                <Database className="h-4 w-4 text-slate-500" />
              </div>
              <h3 className="text-sm font-semibold text-slate-100">Search, Inspect & Handoff</h3>
              <p className="mt-2 text-xs leading-relaxed text-slate-400">
                Sign in, paste your read-only GitHub PAT or DB URI (encrypted with HKDF + AES-256-GCM), and browse tool calls, thinking blocks, and artifacts—or move chats between agents with <code className="text-slate-200">memmix handoff</code>.
              </p>
            </div>
          </div>
        </section>

        {/* Security & Connector Architecture */}
        <section className="mt-14 grid gap-4 md:grid-cols-3">
          <div className="border border-[#1a222d] bg-[#0a0d11] p-4">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-200">
              <ShieldCheck className="h-4 w-4 text-emerald-400" />
              Secret Redaction Before Sync
            </div>
            <p className="mt-1.5 text-xs leading-relaxed text-slate-500">
              Automatically scrubs API keys, GitHub/PyPI/Neon tokens, DB URI passwords, and <code className="text-slate-400">.env</code> lines before anything leaves your laptop.
            </p>
          </div>

          <div className="border border-[#1a222d] bg-[#0a0d11] p-4">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-200">
              <Lock className="h-4 w-4 text-amber-400" />
              HKDF + AES-256-GCM Vault
            </div>
            <p className="mt-1.5 text-xs leading-relaxed text-slate-500">
              Saved dashboard connectors use per-record HKDF-SHA256 keys + AES-GCM AAD bound to your user ID—never exposed to browser JavaScript.
            </p>
          </div>

          <div className="border border-[#1a222d] bg-[#0a0d11] p-4">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-200">
              <GitBranch className="h-4 w-4 text-sky-400" />
              Conflict-Free Multi-Device Git
            </div>
            <p className="mt-1.5 text-xs leading-relaxed text-slate-500">
              Each machine writes only to <code className="text-slate-400">devices/&lt;device-id&gt;/</code> and <code className="text-slate-400">index/devices/&lt;device-id&gt;.json</code>, so two laptops never conflict.
            </p>
          </div>
        </section>

        {/* Quick Credentials Guide Preview */}
        <section className="mt-14 border border-[#1f2733] bg-[#0b0e12] p-6">
          <div className="mb-4 flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-amber-300">
            <KeyRound className="h-4 w-4" />
            <span>How to Get Your Storage Credentials</span>
          </div>
          <div className="grid gap-6 text-xs leading-relaxed text-slate-400 md:grid-cols-3">
            <div>
              <h4 className="font-semibold text-slate-200">1. Private GitHub Repo (PAT)</h4>
              <p className="mt-1">
                GitHub requires a token for private repos (otherwise it returns <code className="text-rose-300">404</code>). Go to{' '}
                <code className="text-slate-300">GitHub → Settings → Developer settings → Fine-grained tokens</code>, select your backup repo (e.g. <code className="text-slate-300">memmix-backup</code>), and grant <strong className="text-slate-200">Contents: Read-only</strong>.
              </p>
            </div>
            <div>
              <h4 className="font-semibold text-slate-200">2. MongoDB Atlas URI</h4>
              <p className="mt-1">
                Create a free M0 cluster, add <code className="text-slate-300">0.0.0.0/0</code> under <strong className="text-slate-200">Network Access</strong> (for Vercel), create a DB user, and copy the <code className="text-slate-300">mongodb+srv://...</code> connection string.
              </p>
            </div>
            <div>
              <h4 className="font-semibold text-slate-200">3. PostgreSQL (Neon / Supabase)</h4>
              <p className="mt-1">
                Create a free Postgres project, copy the pooled <code className="text-slate-300">postgresql://...?sslmode=require</code> URI, and run <code className="text-slate-300">memmix init --storage postgres && memmix sync</code>.
              </p>
            </div>
          </div>
        </section>
        {/* AEO / GEO Frequently Asked Questions */}
        <section className="mt-14 border-t border-[#1a222d] pt-12">
          <div className="mb-6">
            <div className="font-mono text-[11px] uppercase tracking-widest text-amber-400">FAQ</div>
            <h2 className="mt-1 text-xl font-bold tracking-tight text-slate-100">
              Common Questions About Memmix
            </h2>
          </div>
          <div className="grid gap-4 md:grid-cols-2">
            {FAQS.map((item) => (
              <div key={item.q} className="border border-[#1f2733] bg-[#0b0e12] p-5">
                <h3 className="text-xs font-semibold text-slate-100">{item.q}</h3>
                <p className="mt-2 text-xs leading-relaxed text-slate-400">{item.a}</p>
              </div>
            ))}
          </div>
        </section>

        {/* Branded Footer */}
        <footer className="mt-16 flex flex-wrap items-center justify-between gap-4 border-t border-[#1a222d] pt-6 font-mono text-xs text-slate-500">
          <div className="flex items-center gap-2">
            <span className="font-bold text-slate-300">MEMMIX</span>
            <span>·</span>
            <span>
              Built by{' '}
              <a
                href="https://raghavsingla.tech"
                target="_blank"
                rel="noreferrer"
                className="text-amber-400 hover:underline"
              >
                Raghav Singla
              </a>
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-4">
            <Link href="/docs" className="hover:text-slate-300">
              Docs
            </Link>
            <a href="/llms.txt" target="_blank" rel="noreferrer" className="hover:text-slate-300">
              llms.txt
            </a>
            <a href="https://github.com/RaghavOG" target="_blank" rel="noreferrer" className="hover:text-slate-300">
              GitHub
            </a>
            <a href="mailto:04raghavsingla28@gmail.com" className="hover:text-slate-300">
              04raghavsingla28@gmail.com
            </a>
          </div>
        </footer>
      </main>
    </div>
  );
}
