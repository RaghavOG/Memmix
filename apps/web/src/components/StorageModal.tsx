'use client';

import { Check, Database, ExternalLink, FolderGit2, HardDrive, Lock, Trash2, X } from 'lucide-react';
import { useEffect, useState } from 'react';

export interface PublicConnection {
  mode: 'local' | 'github' | 'mongodb' | 'postgres';
  label: string;
  repo?: string;
  branch?: string;
  installationId?: number;
  database?: string;
  schema?: string;
}

interface GitHubRepoOption {
  id: number;
  fullName: string;
  defaultBranch: string;
  private: boolean;
  htmlUrl: string;
  installationId: number;
}

interface SavedConnectionItem {
  id: string;
  mode: PublicConnection['mode'];
  label: string;
  maskedTarget: string;
  isActive: boolean;
}

interface StorageModalProps {
  open: boolean;
  current: PublicConnection;
  initialMode?: 'local' | 'github' | 'mongodb' | 'postgres';
  isHosted?: boolean;
  isAuthenticated?: boolean;
  onClose: () => void;
  onConnected: (next: PublicConnection) => void;
}

export function StorageModal({
  open,
  current,
  initialMode,
  isHosted,
  isAuthenticated,
  onClose,
  onConnected,
}: StorageModalProps) {
  const defaultMode =
    initialMode || (isHosted && current.mode === 'local' ? 'github' : current.mode);
  const [mode, setMode] = useState<'local' | 'github' | 'mongodb' | 'postgres'>(defaultMode);
  const [repo, setRepo] = useState(current.repo || 'RaghavOG/memmix-backup');
  const [branch, setBranch] = useState(current.branch || 'main');
  const [token, setToken] = useState('');
  const [installationId, setInstallationId] = useState<number | undefined>(current.installationId);
  const [ghAppConfigured, setGhAppConfigured] = useState(false);
  const [ghRepos, setGhRepos] = useState<GitHubRepoOption[]>([]);
  const [mongoUri, setMongoUri] = useState('');
  const [mongoDb, setMongoDb] = useState(current.database || 'memmix');
  const [pgUri, setPgUri] = useState('');
  const [pgSchema, setPgSchema] = useState(current.schema || 'public');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedList, setSavedList] = useState<SavedConnectionItem[]>([]);

  useEffect(() => {
    if (open) {
      setMode(initialMode || (isHosted && current.mode === 'local' ? 'github' : current.mode));
      setError(null);
    }
  }, [open, initialMode, isHosted, current.mode]);

  useEffect(() => {
    if (!open || !isAuthenticated) return;
    fetch('/api/connections')
      .then((r) => r.json())
      .then((d) => setSavedList(d.connections || []))
      .catch(() => undefined);
    fetch('/api/github/repos')
      .then((r) => r.json())
      .then((d) => {
        setGhAppConfigured(Boolean(d.appConfigured));
        const repos = (d.repositories || []) as GitHubRepoOption[];
        setGhRepos(repos);
        if (repos.length > 0 && !token.trim()) {
          const matched = repos.find((r) => r.fullName === current.repo) || repos[0];
          setRepo(matched.fullName);
          setBranch(matched.defaultBranch || 'main');
          setInstallationId(matched.installationId);
        }
      })
      .catch(() => undefined);
  }, [open, isAuthenticated, current.repo, token]);

  if (!open) return null;

  async function activateSaved(conn: SavedConnectionItem) {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/connections', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ connectionId: conn.id }),
      });
      if (!res.ok) throw new Error('Could not switch connector');
      onConnected({ mode: conn.mode, label: conn.label });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Switch failed');
    } finally {
      setLoading(false);
    }
  }

  async function removeSaved(id: string) {
    await fetch(`/api/connections?id=${encodeURIComponent(id)}`, { method: 'DELETE' });
    setSavedList((prev) => prev.filter((c) => c.id !== id));
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);

    try {
      const payload =
        mode === 'local'
          ? { mode: 'local' }
          : mode === 'github'
            ? {
                mode: 'github',
                repo: repo.trim(),
                branch: branch.trim() || 'main',
                token: token.trim() || undefined,
                installationId: token.trim() ? undefined : installationId,
              }
            : mode === 'mongodb'
              ? {
                  mode: 'mongodb',
                  uri: mongoUri.trim(),
                  database: mongoDb.trim() || 'memmix',
                  sessionsCollection: 'sessions',
                  messagesCollection: 'messages',
                }
              : { mode: 'postgres', uri: pgUri.trim(), schema: pgSchema.trim() || 'public' };

      const res = await fetch('/api/connection', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Connection failed');
      }
      onConnected(data);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to connect');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#0f172a]/35 p-4 backdrop-blur-md">
      <div className="max-h-[90vh] w-full max-w-xl overflow-y-auto border border-[#242c38] bg-[#0f1318] shadow-2xl">
        <div className="flex items-center justify-between border-b border-[#1f2733] px-5 py-4">
          <div>
            <h2 className="text-base font-semibold tracking-tight text-slate-100">Connect Your Storage</h2>
            <p className="mt-0.5 text-xs text-slate-400">
              {isAuthenticated
                ? 'Saved connectors are encrypted per-record with HKDF + AES-256-GCM.'
                : 'Credentials are encrypted in an httpOnly browser cookie.'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-400 transition hover:bg-[#1a2029] hover:text-slate-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 p-5">
          {savedList.length > 0 && (
            <div className="space-y-1.5 border border-[#1f2733] bg-[#080a0d] p-3">
              <div className="font-mono text-[10px] uppercase tracking-wider text-slate-500">
                Your Encrypted Connectors
              </div>
              {savedList.map((c) => (
                <div
                  key={c.id}
                  className="flex items-center justify-between gap-2 border border-[#1a212c] bg-[#0e1319] px-3 py-2 text-xs"
                >
                  <button
                    type="button"
                    onClick={() => activateSaved(c)}
                    className="min-w-0 flex-1 text-left"
                  >
                    <div className="flex items-center gap-2 font-medium text-slate-200">
                      <span>{c.label}</span>
                      {c.isActive && (
                        <span className="border border-emerald-500/40 bg-emerald-500/10 px-1.5 py-0.5 font-mono text-[9px] text-emerald-300">
                          ACTIVE
                        </span>
                      )}
                    </div>
                    <div className="truncate font-mono text-[10px] text-slate-500">{c.maskedTarget}</div>
                  </button>
                  <button
                    type="button"
                    onClick={() => removeSaved(c.id)}
                    title="Delete saved connector"
                    className="p-1 text-slate-500 hover:text-rose-400"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}

          <div className={`grid gap-2 ${isHosted ? 'grid-cols-3' : 'grid-cols-2 sm:grid-cols-4'}`}>
            {[
              ...(!isHosted ? [{ id: 'local', label: 'Local Live', icon: HardDrive }] : []),
              { id: 'github', label: 'GitHub Repo', icon: FolderGit2 },
              { id: 'mongodb', label: 'MongoDB', icon: Database },
              { id: 'postgres', label: 'PostgreSQL', icon: Database },
            ].map((item) => {
              const Icon = item.icon;
              const active = mode === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setMode(item.id as typeof mode);
                    setError(null);
                  }}
                  className={`flex flex-col items-start gap-1.5 border p-3 text-left text-xs transition ${
                    active
                      ? 'border-amber-500/60 bg-amber-500/10 text-amber-200'
                      : 'border-[#1f2733] bg-[#0b0e12] text-slate-400 hover:border-slate-600 hover:text-slate-200'
                  }`}
                >
                  <Icon className="h-4 w-4" />
                  <span className="font-medium">{item.label}</span>
                </button>
              );
            })}
          </div>

          {mode === 'local' && (
            <div className="border border-[#1f2733] bg-[#0b0e12] p-4 text-xs leading-relaxed text-slate-300">
              Only works when running the dashboard locally on your own machine—reads directly from{' '}
              <code className="text-amber-300">~/.gemini/antigravity</code>,{' '}
              <code className="text-orange-300">~/.claude</code>, and <code className="text-emerald-300">~/.codex</code>.
            </div>
          )}

          {mode === 'github' && (
            <div className="space-y-3">
              <div className="border border-[#1f2733] bg-[#0b0e12] p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2 text-xs font-semibold text-slate-100">
                      <FolderGit2 className="h-4 w-4 text-amber-400" />
                      <span>Connect with GitHub App</span>
                      <span className="border border-emerald-500/40 bg-emerald-500/10 px-1.5 py-0.5 font-mono text-[9px] text-emerald-300">
                        READ-ONLY
                      </span>
                    </div>
                    <p className="mt-0.5 text-[11px] text-slate-400">
                      Grant Contents: Read-only access to only your backup repository—no PAT needed.
                    </p>
                  </div>
                  {ghAppConfigured ? (
                    <a
                      href="/api/github/connect"
                      className="inline-flex items-center gap-1.5 border border-amber-500/60 bg-amber-500/15 px-3 py-1.5 font-mono text-xs font-semibold text-amber-200 transition hover:bg-amber-500/25"
                    >
                      <FolderGit2 className="h-3.5 w-3.5" />
                      <span>{ghRepos.length > 0 ? 'Add / Manage Repo' : 'Connect GitHub'}</span>
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  ) : (
                    <span className="border border-[#242c38] bg-[#11161d] px-2 py-1 font-mono text-[10px] text-slate-400">
                      App env pending
                    </span>
                  )}
                </div>

                {ghRepos.length > 0 && (
                  <div className="mt-3">
                    <label className="mb-1 block font-mono text-[10px] uppercase tracking-wider text-emerald-400">
                      Connected GitHub App Repositories
                    </label>
                    <select
                      value={repo}
                      onChange={(e) => {
                        const selected = ghRepos.find((r) => r.fullName === e.target.value);
                        setRepo(e.target.value);
                        if (selected) {
                          setBranch(selected.defaultBranch || 'main');
                          setInstallationId(selected.installationId);
                          setToken('');
                        }
                      }}
                      className="w-full border border-emerald-500/40 bg-[#080a0d] px-3 py-2 font-mono text-xs text-slate-100 outline-none focus:border-amber-500"
                    >
                      {ghRepos.map((r) => (
                        <option key={r.id} value={r.fullName}>
                          {r.fullName} ({r.defaultBranch}) {r.private ? '· Private' : '· Public'}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>

              <div className="flex items-center gap-3 text-[10px] text-slate-500">
                <span className="h-px flex-1 bg-[#1f2733]" />
                <span>OR ENTER REPO &amp; PAT MANUALLY</span>
                <span className="h-px flex-1 bg-[#1f2733]" />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-300">Repository (owner/repo)</label>
                <input
                  value={repo}
                  onChange={(e) => setRepo(e.target.value)}
                  placeholder="RaghavOG/memmix-backup"
                  required
                  className="w-full border border-[#242c38] bg-[#080a0d] px-3 py-2 font-mono text-xs text-slate-100 outline-none focus:border-amber-500"
                />
              </div>
              <div className="grid grid-cols-3 gap-3">
                <div className="col-span-1">
                  <label className="mb-1 block text-xs font-medium text-slate-300">Branch</label>
                  <input
                    value={branch}
                    onChange={(e) => setBranch(e.target.value)}
                    placeholder="main"
                    className="w-full border border-[#242c38] bg-[#080a0d] px-3 py-2 font-mono text-xs text-slate-100 outline-none focus:border-amber-500"
                  />
                </div>
                <div className="col-span-2">
                  <label className="mb-1 block text-xs font-medium text-slate-300">
                    Read-only GitHub PAT <span className="text-slate-500">(optional if GitHub App connected)</span>
                  </label>
                  <input
                    type="password"
                    value={token}
                    onChange={(e) => {
                      setToken(e.target.value);
                      if (e.target.value.trim()) setInstallationId(undefined);
                    }}
                    placeholder={installationId ? 'Using GitHub App installation token' : 'github_pat_...'}
                    className="w-full border border-[#242c38] bg-[#080a0d] px-3 py-2 font-mono text-xs text-slate-100 outline-none focus:border-amber-500"
                  />
                </div>
              </div>
              <div className="border border-[#1f2733] bg-[#080a0d] p-3 text-[11px] leading-relaxed text-slate-400">
                <div className="mb-1 font-semibold text-slate-200">Steps to sync &amp; connect via GitHub:</div>
                <ol className="list-inside list-decimal space-y-0.5">
                  <li>Run <code className="text-amber-300">memmix init</code> &amp; <code className="text-amber-300">memmix sync</code> locally so <code className="text-slate-300">index/devices/</code> exists.</li>
                  <li>
                    Click <strong className="text-slate-300">Connect GitHub</strong> above and select only your backup repo, <em>or</em> create a{' '}
                    <a
                      href="https://github.com/settings/personal-access-tokens/new"
                      target="_blank"
                      rel="noreferrer"
                      className="text-amber-300 underline hover:text-amber-200"
                    >
                      Fine-grained PAT
                    </a>{' '}
                    with <strong className="text-slate-300">Contents: Read-only</strong>.
                  </li>
                  <li>Click <strong className="text-slate-300">Verify &amp; Connect</strong> below.</li>
                </ol>
              </div>
            </div>
          )}

          {mode === 'mongodb' && (
            <div className="space-y-3">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-300">MongoDB Connection URI</label>
                <input
                  type="password"
                  value={mongoUri}
                  onChange={(e) => setMongoUri(e.target.value)}
                  placeholder="mongodb+srv://user:pass@cluster.mongodb.net"
                  required
                  className="w-full border border-[#242c38] bg-[#080a0d] px-3 py-2 font-mono text-xs text-slate-100 outline-none focus:border-amber-500"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-300">Database Name</label>
                <input
                  value={mongoDb}
                  onChange={(e) => setMongoDb(e.target.value)}
                  placeholder="memmix"
                  className="w-full border border-[#242c38] bg-[#080a0d] px-3 py-2 font-mono text-xs text-slate-100 outline-none focus:border-amber-500"
                />
              </div>
              <div className="border border-[#1f2733] bg-[#080a0d] p-3 text-[11px] leading-relaxed text-slate-400">
                <div className="mb-1 font-semibold text-slate-200">Steps to get your MongoDB URI:</div>
                <ol className="list-inside list-decimal space-y-0.5">
                  <li>Create a free M0 cluster in MongoDB Atlas → <strong className="text-slate-300">Network Access</strong> → allow <code className="text-amber-300">0.0.0.0/0</code> (for Vercel).</li>
                  <li>Under <strong className="text-slate-300">Database Access</strong> create a user, click <strong className="text-slate-300">Connect → Drivers</strong>, and copy <code className="text-slate-300">mongodb+srv://...</code>.</li>
                  <li>Run <code className="text-amber-300">memmix init --storage mongodb</code> &amp; <code className="text-amber-300">memmix sync</code>, then paste the URI above.</li>
                </ol>
              </div>
            </div>
          )}

          {mode === 'postgres' && (
            <div className="space-y-3">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-300">PostgreSQL / Supabase / Neon URI</label>
                <input
                  type="password"
                  value={pgUri}
                  onChange={(e) => setPgUri(e.target.value)}
                  placeholder="postgresql://user:pass@host:5432/postgres"
                  required
                  className="w-full border border-[#242c38] bg-[#080a0d] px-3 py-2 font-mono text-xs text-slate-100 outline-none focus:border-amber-500"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-300">Schema</label>
                <input
                  value={pgSchema}
                  onChange={(e) => setPgSchema(e.target.value)}
                  placeholder="public"
                  className="w-full border border-[#242c38] bg-[#080a0d] px-3 py-2 font-mono text-xs text-slate-100 outline-none focus:border-amber-500"
                />
              </div>
              <div className="border border-[#1f2733] bg-[#080a0d] p-3 text-[11px] leading-relaxed text-slate-400">
                <div className="mb-1 font-semibold text-slate-200">Steps to get your PostgreSQL URI:</div>
                <ol className="list-inside list-decimal space-y-0.5">
                  <li>Create a database on <strong className="text-slate-300">Neon</strong> or <strong className="text-slate-300">Supabase</strong> and copy the <code className="text-slate-300">postgresql://...?sslmode=require</code> URI.</li>
                  <li>Run <code className="text-amber-300">memmix init --storage postgres</code> &amp; <code className="text-amber-300">memmix sync</code> (tables are created automatically).</li>
                  <li>Paste the URI above and click <strong className="text-slate-300">Verify &amp; Connect</strong>.</li>
                </ol>
              </div>
            </div>
          )}

          {error && (
            <div className="border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">{error}</div>
          )}

          <div className="flex items-center justify-between border-t border-[#1f2733] pt-4">
            <span className="flex items-center gap-1.5 text-[11px] text-slate-500">
              <Lock className="h-3.5 w-3.5" /> HKDF + AES-256-GCM encrypted
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="border border-[#242c38] px-3 py-1.5 text-xs text-slate-300 hover:bg-[#161c24]"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={loading}
                className="flex items-center gap-1.5 bg-amber-500 px-4 py-1.5 text-xs font-semibold text-black transition hover:bg-amber-400 disabled:opacity-50"
              >
                <Check className="h-3.5 w-3.5" />
                {loading ? 'Verifying...' : 'Verify & Connect'}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
