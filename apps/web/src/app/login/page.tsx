'use client';

import { ArrowRight, FolderGit2, Lock, ShieldCheck } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';

export default function LoginPage() {
  const router = useRouter();
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [githubEnabled, setGithubEnabled] = useState(false);
  const [dbReady, setDbReady] = useState(true);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const oauthErr = params.get('error');
    if (oauthErr) {
      const errMap: Record<string, string> = {
        oauth_state_mismatch: 'GitHub sign-in expired or state mismatched. Please try again.',
        oauth_not_configured: 'GitHub OAuth is not configured on this server.',
        oauth_token_failed: 'Could not exchange GitHub OAuth code. Please try again.',
        account_disabled: 'This account is disabled. Contact support.',
        oauth_error: 'GitHub sign-in failed. Please try again.',
      };
      setError(errMap[oauthErr] || 'Authentication error. Please try again.');
    }
    const nextParam = params.get('next');
    const safeNext = nextParam && nextParam.startsWith('/') && !nextParam.startsWith('//') ? nextParam : '/dashboard';
    fetch('/api/auth/me')
      .then((r) => r.json())
      .then((d) => {
        if (d.user) router.replace(safeNext);
        setGithubEnabled(Boolean(d.githubOAuthEnabled));
        setDbReady(Boolean(d.platformDbConfigured));
      })
      .catch(() => undefined);
  }, [router]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);

    try {
      const nextParam = new URLSearchParams(window.location.search).get('next');
      const safeNext = nextParam && nextParam.startsWith('/') && !nextParam.startsWith('//') ? nextParam : '/dashboard';
      const endpoint = mode === 'login' ? '/api/auth/login' : '/api/auth/register';
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password, name: mode === 'register' ? name : undefined }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Authentication failed');
      router.push(safeNext);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-[#080a0d] p-4 text-slate-100">
      <div className="w-full max-w-md border border-[#1f2733] bg-[#0b0e12] p-6 shadow-2xl">
        <div className="mb-6 flex items-center justify-between">
          <Link href="/" className="group flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center border border-amber-500/50 bg-amber-500/10 font-mono text-sm font-bold text-amber-400 transition group-hover:border-amber-400">
              M
            </div>
            <div>
              <h1 className="text-base font-bold tracking-tight transition group-hover:text-amber-300">MEMMIX</h1>
              <p className="text-xs text-slate-500">Encrypted AI chat archive &amp; handoff</p>
            </div>
          </Link>
          <Link href="/dashboard" className="font-mono text-xs text-slate-400 hover:text-slate-200">
            Dashboard →
          </Link>
        </div>

        {!dbReady && (
          <div className="mb-4 border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-200">
            <code>DATABASE_URL</code> is not configured yet. Add a PostgreSQL connection string in environment variables to enable user accounts and the admin dashboard.
          </div>
        )}

        <div className="mb-5 grid grid-cols-2 border border-[#1f2733] bg-[#080a0d] p-1">
          {(['login', 'register'] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => {
                setMode(tab);
                setError(null);
              }}
              className={`py-1.5 font-mono text-xs transition ${
                mode === tab ? 'bg-[#161c24] text-amber-300' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {tab === 'login' ? 'Sign In' : 'Create Account'}
            </button>
          ))}
        </div>

        {githubEnabled && (
          <>
            <a
              href="/api/auth/github"
              className="flex w-full items-center justify-center gap-2 border border-[#242c38] bg-[#11161d] py-2.5 text-xs font-medium text-slate-100 transition hover:border-amber-500/50"
            >
              <FolderGit2 className="h-4 w-4 text-amber-400" />
              Continue with GitHub
            </a>
            <div className="my-4 flex items-center gap-3 text-[11px] text-slate-500">
              <span className="h-px flex-1 bg-[#1f2733]" />
              <span>OR EMAIL</span>
              <span className="h-px flex-1 bg-[#1f2733]" />
            </div>
          </>
        )}

        <form onSubmit={handleSubmit} className="space-y-3.5">
          {mode === 'register' && (
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-300">Name</label>
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Raghav"
                className="w-full border border-[#242c38] bg-[#080a0d] px-3 py-2 text-xs text-slate-100 outline-none focus:border-amber-500"
              />
            </div>
          )}

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-300">Email</label>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@example.com"
              required
              className="w-full border border-[#242c38] bg-[#080a0d] px-3 py-2 font-mono text-xs text-slate-100 outline-none focus:border-amber-500"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-300">Password</label>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Minimum 8 characters"
              minLength={8}
              required
              className="w-full border border-[#242c38] bg-[#080a0d] px-3 py-2 font-mono text-xs text-slate-100 outline-none focus:border-amber-500"
            />
          </div>

          {error && (
            <div className="border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">{error}</div>
          )}

          <button
            type="submit"
            disabled={loading || !dbReady}
            className="flex w-full items-center justify-center gap-2 bg-amber-500 py-2 text-xs font-semibold text-black transition hover:bg-amber-400 disabled:opacity-50"
          >
            <span>{loading ? 'Authenticating...' : mode === 'login' ? 'Sign In' : 'Create Account'}</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </form>

        <div className="mt-5 space-y-1.5 border-t border-[#1f2733] pt-4 text-[11px] text-slate-500">
          <div className="flex items-center gap-1.5 text-slate-400">
            <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
            <span>scrypt password hashing + opaque SHA-256 session tokens</span>
          </div>
          <div className="flex items-center gap-1.5">
            <Lock className="h-3.5 w-3.5 text-amber-400" />
            <span>Your DB & GitHub credentials are encrypted per-record via HKDF + AES-256-GCM</span>
          </div>
        </div>
      </div>
    </div>
  );
}
