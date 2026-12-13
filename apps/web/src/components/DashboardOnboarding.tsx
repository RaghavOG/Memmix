'use client';

import { ArrowRight, BookOpen, Check, Copy, Database, FolderGit2, Sparkles, Terminal } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState } from 'react';

interface DashboardOnboardingProps {
  onOpenConnector: (mode: 'github' | 'mongodb' | 'postgres') => void;
}

export function DashboardOnboarding({ onOpenConnector }: DashboardOnboardingProps) {
  const [runtime, setRuntime] = useState<'node' | 'python'>('node');
  const [copiedCli, setCopiedCli] = useState(false);
  const [copiedPrompt, setCopiedPrompt] = useState(false);
  const [origin, setOrigin] = useState('https://memmix.raghavsingla.tech');

  useEffect(() => {
    setOrigin(window.location.origin);
  }, []);

  const cliCommands =
    runtime === 'node'
      ? `npm install -g memmix\nmemmix init\nmemmix sync`
      : `pip install memmix\nmemmix-py init\nmemmix-py sync`;

  const agentPrompt = `Read ${origin}/llm.txt and set up Memmix on my computer (${
    runtime === 'node' ? 'Node.js `memmix` CLI' : 'Python `memmix-py` CLI'
  }) so my Antigravity, Claude Code, and Codex chats sync to my private GitHub repo, MongoDB, or PostgreSQL database.`;

  return (
    <div className="flex-1 overflow-y-auto p-6 sm:p-10">
      <div className="mx-auto max-w-3xl space-y-6">
        <div>
          <div className="inline-flex items-center gap-1.5 border border-amber-500/30 bg-amber-500/10 px-2.5 py-1 font-mono text-[11px] text-amber-300">
            <Terminal className="h-3.5 w-3.5" />
            <span>Step-by-step setup · ~2 minutes</span>
          </div>
          <h2 className="mt-3 text-xl font-bold tracking-tight text-slate-100">
            Sync your local AI chats to view them here
          </h2>
          <p className="mt-1 text-xs leading-relaxed text-slate-400">
            Your chats live on your laptop inside <code className="text-slate-300">~/.gemini</code>,{' '}
            <code className="text-slate-300">~/.claude</code>, and <code className="text-slate-300">~/.codex</code>.
            Run the CLI once on your machine, then connect your storage below.
          </p>
        </div>

        {/* Step 1: Choose Node or Python */}
        <div className="border border-[#1f2733] bg-[#0b0e12]">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1f2733] bg-[#0e1319] px-4 py-2.5">
            <div className="flex items-center gap-2">
              <span className="font-mono text-[11px] font-bold text-amber-400">STEP 1</span>
              <span className="text-xs font-medium text-slate-200">Install &amp; sync from your terminal</span>
            </div>
            <div className="flex items-center gap-1 border border-[#242c38] bg-[#080a0d] p-0.5">
              {(['node', 'python'] as const).map((r) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => setRuntime(r)}
                  className={`px-2.5 py-1 font-mono text-[11px] transition ${
                    runtime === r ? 'bg-amber-500/15 text-amber-300' : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {r === 'node' ? 'Node.js (npm)' : 'Python (pip)'}
                </button>
              ))}
            </div>
          </div>

          <div className="relative p-4">
            <button
              type="button"
              onClick={async () => {
                await navigator.clipboard.writeText(cliCommands);
                setCopiedCli(true);
                setTimeout(() => setCopiedCli(false), 1500);
              }}
              className="absolute top-3 right-3 flex items-center gap-1 border border-[#242c38] bg-[#11161d] px-2.5 py-1 font-mono text-[11px] text-slate-300 hover:border-amber-500/50"
            >
              {copiedCli ? <Check className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3" />}
              <span>{copiedCli ? 'Copied' : 'Copy'}</span>
            </button>
            <pre className="overflow-x-auto font-mono text-xs leading-6 text-slate-200">{cliCommands}</pre>
          </div>
        </div>

        {/* Step 2: AI Agent Prompt */}
        <div className="border border-amber-500/30 bg-amber-500/5 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-amber-200">
              <Sparkles className="h-4 w-4 text-amber-400" />
              <span>Or let your AI coding agent run the setup for you</span>
            </div>
            <button
              type="button"
              onClick={async () => {
                await navigator.clipboard.writeText(agentPrompt);
                setCopiedPrompt(true);
                setTimeout(() => setCopiedPrompt(false), 1500);
              }}
              className="flex items-center gap-1 border border-amber-500/40 bg-[#0b0e12] px-2.5 py-1 font-mono text-[11px] text-amber-200 hover:bg-amber-500/15"
            >
              {copiedPrompt ? <Check className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3" />}
              <span>{copiedPrompt ? 'Copied Prompt' : 'Copy Agent Prompt'}</span>
            </button>
          </div>
          <p className="mt-2 font-mono text-[11px] leading-relaxed text-slate-300">{agentPrompt}</p>
        </div>

        {/* Step 3: Connect Storage */}
        <div className="border border-[#1f2733] bg-[#0b0e12] p-4">
          <div className="mb-3 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <span className="font-mono text-[11px] font-bold text-emerald-400">STEP 2</span>
              <span className="text-xs font-medium text-slate-200">Connect your synced storage</span>
            </div>
            <Link href="/docs" className="flex items-center gap-1 font-mono text-[11px] text-amber-300 hover:underline">
              <BookOpen className="h-3.5 w-3.5" />
              Full CLI Docs
              <ArrowRight className="h-3 w-3" />
            </Link>
          </div>

          <div className="grid gap-2.5 sm:grid-cols-3">
            <button
              type="button"
              onClick={() => onOpenConnector('github')}
              className="flex items-center justify-between border border-[#242c38] bg-[#080a0d] p-3 text-left text-xs transition hover:border-amber-500/60"
            >
              <span className="flex items-center gap-2 font-medium text-slate-200">
                <FolderGit2 className="h-4 w-4 text-amber-400" />
                GitHub Repo
              </span>
              <ArrowRight className="h-3.5 w-3.5 text-slate-500" />
            </button>

            <button
              type="button"
              onClick={() => onOpenConnector('mongodb')}
              className="flex items-center justify-between border border-[#242c38] bg-[#080a0d] p-3 text-left text-xs transition hover:border-emerald-500/60"
            >
              <span className="flex items-center gap-2 font-medium text-slate-200">
                <Database className="h-4 w-4 text-emerald-400" />
                MongoDB
              </span>
              <ArrowRight className="h-3.5 w-3.5 text-slate-500" />
            </button>

            <button
              type="button"
              onClick={() => onOpenConnector('postgres')}
              className="flex items-center justify-between border border-[#242c38] bg-[#080a0d] p-3 text-left text-xs transition hover:border-sky-500/60"
            >
              <span className="flex items-center gap-2 font-medium text-slate-200">
                <Database className="h-4 w-4 text-sky-400" />
                PostgreSQL
              </span>
              <ArrowRight className="h-3.5 w-3.5 text-slate-500" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
