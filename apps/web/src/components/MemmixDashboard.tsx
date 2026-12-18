'use client';

import type { NormalizedMessage, NormalizedSession, ProviderId } from '@memmix/core';
import {
  Cpu,
  Database,
  Download,
  ExternalLink,
  FileText,
  FolderGit2,
  GitBranch,
  HardDrive,
  Laptop,
  LogIn,
  LogOut,
  RefreshCw,
  Search,
  Shield,
  Terminal,
} from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { AuthUser } from '@/lib/auth';
import type { SessionSummary } from '@/lib/data-source';
import { DashboardOnboarding } from './DashboardOnboarding';
import { MessageBlock } from './MessageBlock';
import { StorageModal, type PublicConnection } from './StorageModal';

const PROVIDER_META: Record<ProviderId, { label: string; badge: string; bar: string }> = {
  antigravity: {
    label: 'Antigravity',
    badge: 'border-amber-500/40 bg-amber-500/10 text-amber-300',
    bar: 'bg-amber-400',
  },
  'claude-code': {
    label: 'Claude Code',
    badge: 'border-orange-500/40 bg-orange-500/10 text-orange-300',
    bar: 'bg-orange-400',
  },
  codex: {
    label: 'Codex',
    badge: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300',
    bar: 'bg-emerald-400',
  },
  cursor: {
    label: 'Cursor',
    badge: 'border-sky-500/40 bg-sky-500/10 text-sky-300',
    bar: 'bg-sky-400',
  },
  'gemini-cli': {
    label: 'Gemini CLI',
    badge: 'border-indigo-500/40 bg-indigo-500/10 text-indigo-300',
    bar: 'bg-indigo-400',
  },
  'copilot-cli': {
    label: 'Copilot CLI',
    badge: 'border-violet-500/40 bg-violet-500/10 text-violet-300',
    bar: 'bg-violet-400',
  },
  chatgpt: {
    label: 'ChatGPT',
    badge: 'border-teal-500/40 bg-teal-500/10 text-teal-300',
    bar: 'bg-teal-400',
  },
  'claude-web': {
    label: 'Claude.ai',
    badge: 'border-rose-500/40 bg-rose-500/10 text-rose-300',
    bar: 'bg-rose-400',
  },
};

export function MemmixDashboard({
  initialConnection,
  initialUser,
  platformDbConfigured,
  isHosted = false,
}: {
  initialConnection: PublicConnection;
  initialUser: AuthUser | null;
  platformDbConfigured: boolean;
  isHosted?: boolean;
}) {
  const [user, setUser] = useState<AuthUser | null>(initialUser);
  const [connection, setConnection] = useState<PublicConnection>(initialConnection);
  const [modalOpen, setModalOpen] = useState(false);
  const [modalInitialMode, setModalInitialMode] = useState<'local' | 'github' | 'mongodb' | 'postgres' | undefined>(
    undefined
  );

  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [loadingList, setLoadingList] = useState(true);
  const [listError, setListError] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [providerFilter, setProviderFilter] = useState<string>('all');
  const [deviceFilter, setDeviceFilter] = useState<string>('all');
  const [accountFilter, setAccountFilter] = useState<string>('all');

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<{
    session: NormalizedSession;
    messages: NormalizedMessage[];
    githubUrl?: string;
  } | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [activeTab, setActiveTab] = useState<'thread' | 'artifacts'>('thread');

  const searchInputRef = useRef<HTMLInputElement>(null);

  const fetchSessions = useCallback(async () => {
    setLoadingList(true);
    setListError(null);
    try {
      const params = new URLSearchParams();
      if (searchQuery.trim()) params.set('q', searchQuery.trim());
      if (providerFilter !== 'all') params.set('provider', providerFilter);
      if (deviceFilter !== 'all') params.set('device', deviceFilter);
      if (accountFilter !== 'all') params.set('account', accountFilter);

      const res = await fetch(`/api/sessions?${params.toString()}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to fetch sessions');
      setSessions(data.sessions || []);
      if (data.sessions?.length > 0 && !selectedId) {
        setSelectedId(data.sessions[0].id);
      }
    } catch (err) {
      setListError(err instanceof Error ? err.message : 'Unable to load sessions');
    } finally {
      setLoadingList(false);
    }
  }, [accountFilter, deviceFilter, providerFilter, searchQuery, selectedId]);

  useEffect(() => {
    fetchSessions();
  }, [fetchSessions]);

  useEffect(() => {
    if (!selectedId) {
      setDetail(null);
      return;
    }
    let cancelled = false;
    setLoadingDetail(true);
    setActiveTab('thread');

    fetch(`/api/sessions/${encodeURIComponent(selectedId)}`)
      .then((r) => r.json())
      .then((data) => {
        if (!cancelled && data.session) {
          setDetail(data);
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingDetail(false);
      });

    return () => {
      cancelled = true;
    };
  }, [selectedId]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('github')) {
      setModalInitialMode('github');
      setModalOpen(true);
      window.history.replaceState({}, '', window.location.pathname);
    }
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === '/' && document.activeElement?.tagName !== 'INPUT') {
        e.preventDefault();
        searchInputRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const devices = useMemo(() => Array.from(new Set(sessions.map((s) => s.deviceId))), [sessions]);
  const accounts = useMemo(() => Array.from(new Set(sessions.map((s) => s.accountLabel))), [sessions]);

  const totalTokens = useMemo(
    () => sessions.reduce((acc, s) => acc + s.totalInputTokens + s.totalOutputTokens, 0),
    [sessions]
  );

  function exportCurrentMarkdown() {
    if (!detail) return;
    const { session, messages } = detail;
    const md = [
      `# ${session.title}`,
      '',
      `- Provider: ${session.provider}`,
      `- Device: ${session.deviceId} (${session.accountLabel})`,
      session.projectPath ? `- Project: ${session.projectPath}` : '',
      '',
      ...messages.map((m) => `## ${m.role.toUpperCase()} (${m.createdAt})\n\n${m.content}\n`),
    ]
      .filter(Boolean)
      .join('\n');
    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${session.provider}-${session.externalId}.md`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-[#080a0d] text-slate-100">
      {/* Top Bar */}
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-[#1f2733] bg-[#0b0e12] px-4 py-2.5">
        <Link href="/" title="Memmix Home" className="group flex items-center gap-3">
          <div className="flex h-8 w-8 items-center justify-center border border-amber-500/50 bg-amber-500/10 font-mono text-sm font-bold text-amber-400 transition group-hover:border-amber-400 group-hover:bg-amber-500/20">
            M
          </div>
          <div>
            <div className="flex items-center gap-2">
              <span className="text-sm font-bold tracking-tight text-slate-100 transition group-hover:text-amber-300">
                MEMMIX
              </span>
              <span className="border border-[#242c38] bg-[#11161d] px-1.5 py-0.5 font-mono text-[10px] text-slate-400">
                v0.1.2
              </span>
            </div>
            <p className="text-[11px] text-slate-500">Unified AI coding conversation archive</p>
          </div>
        </Link>

        {/* Global Search */}
        <div className="relative flex-1 max-w-md">
          <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
          <input
            ref={searchInputRef}
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search chats, projects, branches... (press /)"
            className="w-full border border-[#1f2733] bg-[#080a0d] py-1.5 pr-3 pl-9 font-mono text-xs text-slate-100 outline-none transition focus:border-amber-500/70"
          />
        </div>

        {/* Storage Controls */}
        <div className="flex items-center gap-2">
          <div className="hidden items-center gap-4 border border-[#1f2733] bg-[#080a0d] px-3 py-1.5 font-mono text-[11px] text-slate-400 lg:flex">
            <span>{sessions.length} chats</span>
            <span>{(totalTokens / 1000).toFixed(1)}k tok</span>
          </div>

          <button
            type="button"
            onClick={() => {
              setModalInitialMode(undefined);
              setModalOpen(true);
            }}
            className="flex items-center gap-2 border border-[#242c38] bg-[#11161d] px-3 py-1.5 text-xs text-slate-200 transition hover:border-amber-500/50"
          >
            <span
              className={`h-2 w-2 rounded-full ${
                listError
                  ? 'bg-rose-400'
                  : isHosted && connection.mode === 'local'
                    ? 'bg-amber-400'
                    : 'bg-emerald-400'
              }`}
            />
            {connection.mode === 'github' ? (
              <FolderGit2 className="h-3.5 w-3.5 text-amber-400" />
            ) : connection.mode === 'local' ? (
              <HardDrive className="h-3.5 w-3.5 text-amber-400" />
            ) : (
              <Database className="h-3.5 w-3.5 text-sky-400" />
            )}
            <span className="font-mono text-[11px]">
              {isHosted && connection.mode === 'local' ? 'Connect Storage' : connection.label}
            </span>
          </button>

          <Link
            href="/docs"
            className="hidden border border-[#242c38] bg-[#11161d] px-2.5 py-1.5 font-mono text-[11px] text-slate-300 transition hover:border-amber-500/50 hover:text-slate-100 sm:inline-block"
          >
            Docs
          </Link>

          <a
            href="/llm.txt"
            target="_blank"
            rel="noreferrer"
            title="Agent instructions (llm.txt)"
            className="hidden border border-[#242c38] bg-[#11161d] px-2.5 py-1.5 font-mono text-[11px] text-slate-400 transition hover:border-slate-500 hover:text-slate-100 sm:inline-block"
          >
            llm.txt
          </a>

          {user ? (
            <>
              {user.role === 'admin' && (
                <Link
                  href="/admin"
                  className="flex items-center gap-1 border border-amber-500/40 bg-amber-500/10 px-2.5 py-1.5 font-mono text-[11px] text-amber-300 hover:bg-amber-500/20"
                >
                  <Shield className="h-3 w-3" />
                  Admin
                </Link>
              )}
              <button
                type="button"
                onClick={async () => {
                  await fetch('/api/auth/logout', { method: 'POST' });
                  setUser(null);
                  window.location.href = '/login';
                }}
                title={`Signed in as ${user.email || user.githubLogin}`}
                className="flex items-center gap-1 border border-[#242c38] bg-[#11161d] px-2.5 py-1.5 font-mono text-[11px] text-slate-300 hover:border-rose-500/50"
              >
                <LogOut className="h-3 w-3" />
                <span className="hidden sm:inline">{user.githubLogin || user.name || 'Sign Out'}</span>
              </button>
            </>
          ) : (
            platformDbConfigured && (
              <Link
                href="/login"
                className="flex items-center gap-1.5 border border-amber-500/40 bg-amber-500/10 px-3 py-1.5 font-mono text-[11px] text-amber-200 hover:bg-amber-500/20"
              >
                <LogIn className="h-3 w-3" />
                Sign In
              </Link>
            )
          )}

          <button
            type="button"
            onClick={fetchSessions}
            title="Refresh"
            className="border border-[#242c38] bg-[#11161d] p-1.5 text-slate-300 transition hover:border-slate-500 hover:text-white"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loadingList ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </header>

      {/* Main Split Workspace */}
      <div className="flex min-h-0 flex-1 flex-col md:flex-row">
        {/* Left Sidebar: Filters + Session Stream */}
        <aside className="flex w-full flex-col border-b border-[#1f2733] bg-[#0b0e12] md:w-[370px] md:border-r md:border-b-0">
          {/* Filters */}
          <div className="space-y-2.5 border-b border-[#1f2733] p-3">
            <div className="flex flex-wrap gap-1.5">
              {(['all', 'antigravity', 'claude-code', 'codex', 'cursor', 'gemini-cli', 'copilot-cli', 'chatgpt', 'claude-web'] as const).map((pid) => {
                const active = providerFilter === pid;
                return (
                  <button
                    key={pid}
                    type="button"
                    onClick={() => setProviderFilter(pid)}
                    className={`border px-2 py-1 font-mono text-[11px] transition ${
                      active
                        ? 'border-amber-500/60 bg-amber-500/15 text-amber-200'
                        : 'border-[#1f2733] bg-[#080a0d] text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {pid === 'all' ? 'All Tools' : PROVIDER_META[pid].label}
                  </button>
                );
              })}
            </div>

            <div className="grid grid-cols-2 gap-2">
              <select
                value={deviceFilter}
                onChange={(e) => setDeviceFilter(e.target.value)}
                className="border border-[#1f2733] bg-[#080a0d] px-2 py-1 font-mono text-[11px] text-slate-300 outline-none"
              >
                <option value="all">All Devices</option>
                {devices.map((d) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
              </select>

              <select
                value={accountFilter}
                onChange={(e) => setAccountFilter(e.target.value)}
                className="border border-[#1f2733] bg-[#080a0d] px-2 py-1 font-mono text-[11px] text-slate-300 outline-none"
              >
                <option value="all">All Accounts</option>
                {accounts.map((a) => (
                  <option key={a} value={a}>
                    {a}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Session List */}
          <div className="flex-1 overflow-y-auto divide-y divide-[#171d26]">
            {listError && (
              <div className="m-3 border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-300">
                {listError}
              </div>
            )}

            {!loadingList && sessions.length === 0 && !listError && (
              <div className="p-6 text-center text-xs text-slate-400">
                <Terminal className="mx-auto mb-2 h-6 w-6 text-slate-600" />
                <p className="font-medium text-slate-300">No conversations found</p>
                <p className="mt-1 text-slate-500">
                  Run <code className="text-amber-400">memmix init && memmix sync</code> or connect your storage source.
                </p>
                <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                  {!user && platformDbConfigured && (
                    <Link
                      href="/login"
                      className="border border-amber-500/40 bg-amber-500/10 px-3 py-1.5 font-mono text-[11px] text-amber-200 hover:bg-amber-500/20"
                    >
                      Sign In
                    </Link>
                  )}
                  <button
                    type="button"
                    onClick={() => setModalOpen(true)}
                    className="border border-[#242c38] bg-[#11161d] px-3 py-1.5 font-mono text-[11px] text-slate-200 hover:border-amber-500/50"
                  >
                    Connect Storage
                  </button>
                </div>
              </div>
            )}

            {sessions.map((s) => {
              const meta = PROVIDER_META[s.provider];
              const isSelected = selectedId === s.id;
              return (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => setSelectedId(s.id)}
                  className={`relative flex w-full flex-col gap-1.5 px-4 py-3 text-left transition ${
                    isSelected ? 'bg-[#141a23]' : 'hover:bg-[#10141b]'
                  }`}
                >
                  {isSelected && <span className={`absolute top-0 bottom-0 left-0 w-0.5 ${meta.bar}`} />}
                  <div className="flex items-center justify-between gap-2">
                    <span className={`border px-1.5 py-0.5 font-mono text-[10px] ${meta.badge}`}>
                      {meta.label}
                    </span>
                    <span className="font-mono text-[10px] text-slate-500">
                      {new Date(s.lastMessageAt).toLocaleDateString()}
                    </span>
                  </div>

                  <div className="line-clamp-2 text-xs font-medium leading-snug text-slate-100">{s.title}</div>

                  <div className="flex flex-wrap items-center gap-2 font-mono text-[10px] text-slate-500">
                    <span className="flex items-center gap-1">
                      <Laptop className="h-3 w-3" />
                      {s.deviceId}
                    </span>
                    <span>· {s.accountLabel}</span>
                    <span>· {s.messageCount} msgs</span>
                  </div>
                </button>
              );
            })}
          </div>
        </aside>

        {/* Right Pane: Thread Detail */}
        <main className="flex min-w-0 flex-1 flex-col overflow-hidden bg-[#080a0d]">
          {loadingDetail && (
            <div className="flex flex-1 items-center justify-center font-mono text-xs text-slate-400">
              Loading conversation transcript...
            </div>
          )}

          {!loadingDetail && !detail && sessions.length === 0 && (
            <DashboardOnboarding
              onOpenConnector={(mode) => {
                setModalInitialMode(mode);
                setModalOpen(true);
              }}
            />
          )}

          {!loadingDetail && !detail && sessions.length > 0 && (
            <div className="flex flex-1 flex-col items-center justify-center p-8 text-center">
              <div className="max-w-md border border-[#1f2733] bg-[#0d1117] p-6">
                <h2 className="text-sm font-semibold text-slate-100">Select a conversation to inspect</h2>
                <p className="mt-1.5 text-xs leading-relaxed text-slate-400">
                  Browse transcripts across Antigravity, Claude Code, and OpenAI Codex—including tool calls, reasoning blocks, and artifacts.
                </p>
              </div>
            </div>
          )}

          {!loadingDetail && detail && (
            <>
              {/* Thread Header */}
              <div className="border-b border-[#1f2733] bg-[#0b0e12] px-6 py-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="mb-1.5 flex flex-wrap items-center gap-2">
                      <span
                        className={`border px-2 py-0.5 font-mono text-[10px] ${
                          PROVIDER_META[detail.session.provider].badge
                        }`}
                      >
                        {PROVIDER_META[detail.session.provider].label}
                      </span>
                      <span className="font-mono text-[11px] text-slate-400">
                        {detail.session.deviceId} ({detail.session.accountLabel})
                      </span>
                      {detail.session.modelPrimary && (
                        <span className="flex items-center gap-1 font-mono text-[11px] text-slate-400">
                          <Cpu className="h-3 w-3" />
                          {detail.session.modelPrimary}
                        </span>
                      )}
                    </div>
                    <h1 className="text-base font-semibold tracking-tight text-slate-100">{detail.session.title}</h1>
                    <div className="mt-1.5 flex flex-wrap items-center gap-4 font-mono text-[11px] text-slate-500">
                      {detail.session.projectPath && <span>{detail.session.projectPath}</span>}
                      {detail.session.gitBranch && (
                        <span className="flex items-center gap-1 text-slate-400">
                          <GitBranch className="h-3 w-3" />
                          {detail.session.gitBranch}
                        </span>
                      )}
                      <span>
                        {detail.session.totalInputTokens.toLocaleString()} in /{' '}
                        {detail.session.totalOutputTokens.toLocaleString()} out
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    {detail.githubUrl && (
                      <a
                        href={detail.githubUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="flex items-center gap-1.5 border border-[#242c38] bg-[#11161d] px-3 py-1.5 text-xs text-slate-200 hover:border-slate-500"
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                        GitHub
                      </a>
                    )}
                    <button
                      type="button"
                      onClick={exportCurrentMarkdown}
                      className="flex items-center gap-1.5 border border-[#242c38] bg-[#11161d] px-3 py-1.5 text-xs text-slate-200 hover:border-amber-500/60"
                    >
                      <Download className="h-3.5 w-3.5" />
                      Export .md
                    </button>
                  </div>
                </div>

                {detail.session.artifacts && detail.session.artifacts.length > 0 && (
                  <div className="mt-3 flex gap-2 border-t border-[#1f2733] pt-3">
                    <button
                      type="button"
                      onClick={() => setActiveTab('thread')}
                      className={`px-3 py-1 font-mono text-xs ${
                        activeTab === 'thread' ? 'bg-amber-500/15 text-amber-300' : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      Transcript ({detail.messages.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveTab('artifacts')}
                      className={`flex items-center gap-1.5 px-3 py-1 font-mono text-xs ${
                        activeTab === 'artifacts'
                          ? 'bg-amber-500/15 text-amber-300'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      <FileText className="h-3.5 w-3.5" />
                      Artifacts ({detail.session.artifacts.length})
                    </button>
                  </div>
                )}
              </div>

              {/* Scrollable Messages or Artifacts */}
              <div className="flex-1 overflow-y-auto p-5">
                {activeTab === 'thread' ? (
                  <div className="mx-auto max-w-4xl space-y-3">
                    {detail.messages.map((m) => (
                      <MessageBlock key={m.id} message={m} />
                    ))}
                  </div>
                ) : (
                  <div className="mx-auto max-w-4xl space-y-4">
                    {detail.session.artifacts?.map((art) => (
                      <div key={art.filename} className="border border-[#1f2733] bg-[#0d1117]">
                        <div className="border-b border-[#1f2733] bg-[#11161d] px-4 py-2 font-mono text-xs font-semibold text-amber-300">
                          {art.filename}
                        </div>
                        <pre className="overflow-x-auto p-4 font-mono text-xs leading-relaxed whitespace-pre-wrap text-slate-200">
                          {art.content}
                        </pre>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          )}
        </main>
      </div>

      <StorageModal
        open={modalOpen}
        current={connection}
        initialMode={modalInitialMode}
        isHosted={isHosted}
        isAuthenticated={Boolean(user)}
        onClose={() => setModalOpen(false)}
        onConnected={(next) => {
          setConnection(next);
          setSelectedId(null);
          fetchSessions();
        }}
      />
    </div>
  );
}
