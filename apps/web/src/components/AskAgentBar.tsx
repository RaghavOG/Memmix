'use client';

import { Check, Code2, Copy, ExternalLink, Sparkles, Terminal } from 'lucide-react';
import { useEffect, useState } from 'react';

type RuntimeMode = 'node' | 'python';

interface AskAgentBarProps {
  runtime?: RuntimeMode;
  onRuntimeChange?: (next: RuntimeMode) => void;
  title?: string;
  compact?: boolean;
}

export function AskAgentBar({
  runtime: controlledRuntime,
  onRuntimeChange,
  title = 'Ask your IDE or AI coding agent to set up Memmix',
  compact = false,
}: AskAgentBarProps) {
  const [internalRuntime, setInternalRuntime] = useState<RuntimeMode>('node');
  const runtime = controlledRuntime ?? internalRuntime;
  const setRuntime = onRuntimeChange ?? setInternalRuntime;

  const [origin, setOrigin] = useState('https://memmix.raghavsingla.tech');
  const [feedback, setFeedback] = useState<string | null>(null);
  const [copiedOneLiner, setCopiedOneLiner] = useState(false);

  useEffect(() => {
    setOrigin(window.location.origin);
  }, []);

  const bin = runtime === 'node' ? 'memmix' : 'memmix-py';
  const installCmd = runtime === 'node' ? 'npm install -g memmix' : 'pip install memmix';
  const oneLiner = `${installCmd} && ${bin} init && ${bin} sync && ${bin} open`;

  const prompt = [
    `Read ${origin}/llm.txt and set up Memmix on this computer (${runtime === 'node' ? 'Node.js `memmix` CLI' : 'Python `memmix-py` CLI'}).`,
    `1. Install via \`${installCmd}\`.`,
    `2. Run \`${bin} scan\` to detect my local Antigravity, Claude Code, and OpenAI Codex sessions.`,
    `3. Help me run \`${bin} init\` to sync incrementally to my own private GitHub repo, MongoDB, or PostgreSQL database, then run \`${bin} sync\`.`,
  ].join('\n');

  function notify(msg: string) {
    setFeedback(msg);
    setTimeout(() => setFeedback(null), 2600);
  }

  async function copyPrompt(label: string) {
    try {
      await navigator.clipboard.writeText(prompt);
      notify(label);
    } catch {
      notify('Ready — paste the prompt below into your IDE.');
    }
  }

  async function launchTarget(id: 'claude' | 'cursor' | 'vscode' | 'codex' | 'antigravity') {
    const encoded = encodeURIComponent(prompt);
    await copyPrompt(
      id === 'antigravity'
        ? 'Prompt copied — paste in Antigravity chat'
        : id === 'vscode'
          ? 'Prompt copied — opening VS Code (paste in Copilot Chat or terminal)'
          : id === 'cursor'
            ? 'Opening Cursor & copied prompt to clipboard'
            : id === 'claude'
              ? 'Opened Claude & copied prompt to clipboard'
              : 'Opened ChatGPT / Codex & copied prompt to clipboard'
    );

    if (id === 'claude') {
      window.open(`https://claude.ai/new?q=${encoded}`, '_blank', 'noopener,noreferrer');
    } else if (id === 'codex') {
      window.open(`https://chatgpt.com/?q=${encoded}`, '_blank', 'noopener,noreferrer');
    } else if (id === 'cursor') {
      window.location.href = `cursor://anysphere.cursor-deeplink/prompt?text=${encoded}`;
    } else if (id === 'vscode') {
      window.location.href = 'vscode://';
    }
  }

  const targets: Array<{
    id: 'claude' | 'cursor' | 'vscode' | 'codex' | 'antigravity';
    label: string;
    sub: string;
    accent: string;
    external: boolean;
  }> = [
    {
      id: 'claude',
      label: 'Open in Claude',
      sub: 'Web / Claude Code',
      accent: 'border-orange-500/40 hover:border-orange-400 text-orange-200',
      external: true,
    },
    {
      id: 'cursor',
      label: 'Open in Cursor',
      sub: 'Deep link + prompt',
      accent: 'border-sky-500/40 hover:border-sky-400 text-sky-200',
      external: true,
    },
    {
      id: 'vscode',
      label: 'Open in VS Code',
      sub: 'App + copy prompt',
      accent: 'border-indigo-500/40 hover:border-indigo-400 text-indigo-200',
      external: true,
    },
    {
      id: 'codex',
      label: 'Open in Codex / ChatGPT',
      sub: 'Web / Codex CLI',
      accent: 'border-emerald-500/40 hover:border-emerald-400 text-emerald-200',
      external: true,
    },
    {
      id: 'antigravity',
      label: 'Antigravity',
      sub: 'Copy setup prompt',
      accent: 'border-amber-500/40 hover:border-amber-400 text-amber-200',
      external: false,
    },
  ];

  return (
    <div className="border border-amber-500/30 bg-amber-500/[0.04] p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 text-xs font-semibold text-amber-200 sm:text-sm">
          <Sparkles className="h-4 w-4 text-amber-400" />
          <span>{title}</span>
        </div>

        <div className="inline-flex border border-[#242c38] bg-[#080a0d] p-0.5">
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

      {/* IDE / Agent Launcher Buttons */}
      <div className="mt-3.5 grid gap-2 sm:grid-cols-3 lg:grid-cols-5">
        {targets.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => launchTarget(t.id)}
            className={`flex items-center justify-between gap-2 border bg-[#0b0e12] px-3 py-2 text-left transition ${t.accent}`}
          >
            <div className="min-w-0">
              <div className="truncate text-xs font-semibold">{t.label}</div>
              <div className="truncate font-mono text-[10px] text-slate-400">{t.sub}</div>
            </div>
            {t.external ? (
              <ExternalLink className="h-3.5 w-3.5 shrink-0 opacity-75" />
            ) : (
              <Copy className="h-3.5 w-3.5 shrink-0 opacity-75" />
            )}
          </button>
        ))}
      </div>

      {feedback && (
        <div className="mt-2.5 flex items-center gap-1.5 font-mono text-[11px] text-emerald-300">
          <Check className="h-3.5 w-3.5" />
          <span>{feedback}</span>
        </div>
      )}

      {/* One-liner CLI command */}
      <div className="mt-3.5 border border-[#1f2733] bg-[#080a0d]">
        <div className="flex items-center justify-between border-b border-[#1f2733] bg-[#0d1117] px-3 py-1.5 font-mono text-[10px] text-slate-400">
          <span className="flex items-center gap-1.5">
            <Terminal className="h-3 w-3 text-amber-400" />
            Copy-paste 1-line terminal install &amp; sync
          </span>
          <button
            type="button"
            onClick={async () => {
              await navigator.clipboard.writeText(oneLiner);
              setCopiedOneLiner(true);
              setTimeout(() => setCopiedOneLiner(false), 1500);
            }}
            className="flex items-center gap-1 text-slate-300 hover:text-amber-300"
          >
            {copiedOneLiner ? <Check className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3" />}
            <span>{copiedOneLiner ? 'Copied!' : 'Copy Command'}</span>
          </button>
        </div>
        <pre className="overflow-x-auto px-3 py-2.5 font-mono text-xs text-slate-200">$ {oneLiner}</pre>
      </div>

      {/* Expandable / compact AI Agent Prompt */}
      {!compact && (
        <div className="mt-3 border border-[#1f2733] bg-[#080a0d]">
          <div className="flex items-center justify-between border-b border-[#1f2733] bg-[#0d1117] px-3 py-1.5 font-mono text-[10px] text-slate-400">
            <span className="flex items-center gap-1.5">
              <Code2 className="h-3 w-3 text-amber-400" />
              Ready-to-paste /llm.txt prompt for any AI coding tool
            </span>
            <button
              type="button"
              onClick={() => copyPrompt('Copied /llm.txt setup prompt!')}
              className="flex items-center gap-1 text-slate-300 hover:text-amber-300"
            >
              <Copy className="h-3 w-3" />
              <span>Copy Prompt</span>
            </button>
          </div>
          <pre className="overflow-x-auto whitespace-pre-wrap p-3 font-mono text-[11px] leading-relaxed text-slate-300">
            {prompt}
          </pre>
        </div>
      )}
    </div>
  );
}
