'use client';

import type { NormalizedMessage } from '@memmix/core';
import { Bot, Brain, Check, ChevronDown, ChevronRight, Copy, Terminal, User, Wrench } from 'lucide-react';
import { useState } from 'react';

function renderContentSegments(text: string) {
  const parts = text.split(/(```[\s\S]*?```)/g);
  return parts.map((part, idx) => {
    if (part.startsWith('```') && part.endsWith('```')) {
      const inner = part.slice(3, -3);
      const firstNl = inner.indexOf('\n');
      const lang = firstNl > -1 ? inner.slice(0, firstNl).trim() : '';
      const code = firstNl > -1 ? inner.slice(firstNl + 1) : inner;
      return <CodeBlock key={idx} lang={lang} code={code} />;
    }
    return (
      <div key={idx} className="whitespace-pre-wrap break-words text-[13.5px] leading-relaxed text-slate-200">
        {part}
      </div>
    );
  });
}

function CodeBlock({ lang, code }: { lang: string; code: string }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    await navigator.clipboard.writeText(code);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <div className="my-3 overflow-hidden border border-[#1f2733] bg-[#07090c]">
      <div className="flex items-center justify-between border-b border-[#1f2733] bg-[#0d1117] px-3 py-1.5 text-[11px] text-slate-400">
        <span className="font-mono uppercase tracking-wider">{lang || 'code'}</span>
        <button
          type="button"
          onClick={handleCopy}
          className="flex items-center gap-1 text-slate-400 transition hover:text-slate-100"
        >
          {copied ? <Check className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3" />}
          <span>{copied ? 'Copied' : 'Copy'}</span>
        </button>
      </div>
      <pre className="overflow-x-auto p-3 font-mono text-xs leading-relaxed text-slate-200">{code}</pre>
    </div>
  );
}

export function MessageBlock({ message }: { message: NormalizedMessage }) {
  const [showThinking, setShowThinking] = useState(false);
  const [showTools, setShowTools] = useState(false);

  const roleMeta = {
    user: { label: 'USER', icon: User, border: 'border-l-amber-500', badge: 'text-amber-300 bg-amber-500/10' },
    assistant: {
      label: 'ASSISTANT',
      icon: Bot,
      border: 'border-l-emerald-500',
      badge: 'text-emerald-300 bg-emerald-500/10',
    },
    system: { label: 'SYSTEM', icon: Terminal, border: 'border-l-slate-500', badge: 'text-slate-300 bg-slate-500/10' },
    tool: { label: 'TOOL', icon: Wrench, border: 'border-l-sky-500', badge: 'text-sky-300 bg-sky-500/10' },
  }[message.role];

  const Icon = roleMeta.icon;

  return (
    <article className={`border border-[#1f2733] border-l-2 ${roleMeta.border} bg-[#0d1117] p-4`}>
      <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className={`inline-flex items-center gap-1.5 px-2 py-0.5 font-mono text-[11px] font-semibold ${roleMeta.badge}`}>
            <Icon className="h-3 w-3" />
            {roleMeta.label}
          </span>
          {message.model && (
            <span className="font-mono text-[11px] text-slate-400">{message.model}</span>
          )}
        </div>
        <div className="flex items-center gap-3 font-mono text-[11px] text-slate-500">
          {(message.inputTokens || message.outputTokens) && (
            <span>
              {message.inputTokens ?? 0} in / {message.outputTokens ?? 0} out
            </span>
          )}
          <span>{new Date(message.createdAt).toLocaleString()}</span>
        </div>
      </div>

      {message.thinking && (
        <div className="mb-3 border border-[#1f2733] bg-[#080b0f]">
          <button
            type="button"
            onClick={() => setShowThinking((v) => !v)}
            className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs font-medium text-slate-400 hover:text-slate-200"
          >
            {showThinking ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
            <Brain className="h-3.5 w-3.5 text-amber-400" />
            <span>Reasoning / Thinking</span>
          </button>
          {showThinking && (
            <pre className="max-h-96 overflow-auto border-t border-[#1f2733] p-3 font-mono text-xs leading-relaxed whitespace-pre-wrap text-slate-300">
              {message.thinking}
            </pre>
          )}
        </div>
      )}

      {message.content && <div className="space-y-2">{renderContentSegments(message.content)}</div>}

      {message.toolCalls && message.toolCalls.length > 0 && (
        <div className="mt-3 border border-[#1f2733] bg-[#080b0f]">
          <button
            type="button"
            onClick={() => setShowTools((v) => !v)}
            className="flex w-full items-center justify-between px-3 py-2 text-left text-xs font-medium text-slate-400 hover:text-slate-200"
          >
            <span className="flex items-center gap-2">
              {showTools ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
              <Wrench className="h-3.5 w-3.5 text-sky-400" />
              <span>
                {message.toolCalls.length} Tool Call{message.toolCalls.length === 1 ? '' : 's'}:{' '}
                <code className="text-slate-300">{message.toolCalls.map((t) => t.name).join(', ')}</code>
              </span>
            </span>
          </button>
          {showTools && (
            <div className="divide-y divide-[#1f2733] border-t border-[#1f2733]">
              {message.toolCalls.map((tc, idx) => (
                <div key={idx} className="space-y-2 p-3 font-mono text-xs">
                  <div className="flex items-center justify-between text-sky-300">
                    <span>{tc.name}</span>
                    {tc.status && <span className="text-[11px] text-slate-500">{tc.status}</span>}
                  </div>
                  {tc.input !== undefined && (
                    <div>
                      <div className="mb-1 text-[10px] uppercase tracking-wider text-slate-500">Input</div>
                      <pre className="max-h-60 overflow-auto bg-[#050709] p-2 text-[11px] text-slate-300">
                        {typeof tc.input === 'string' ? tc.input : JSON.stringify(tc.input, null, 2)}
                      </pre>
                    </div>
                  )}
                  {tc.output && (
                    <div>
                      <div className="mb-1 text-[10px] uppercase tracking-wider text-slate-500">Output</div>
                      <pre className="max-h-60 overflow-auto bg-[#050709] p-2 text-[11px] whitespace-pre-wrap text-slate-300">
                        {tc.output}
                      </pre>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </article>
  );
}
