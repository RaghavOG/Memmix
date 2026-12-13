'use client';

import { Activity, ArrowLeft, Database, RefreshCw, Shield, Users } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';

interface AdminStatsPayload {
  stats: {
    totalUsers: number;
    activeUsers7d: number;
    signups24h: number;
    disabledUsers: number;
    activeSessions: number;
    connectionsByMode: Array<{ mode: string; cnt: number }>;
  };
  users: Array<{
    id: string;
    email: string | null;
    name: string | null;
    githubLogin: string | null;
    role: 'user' | 'admin';
    isDisabled: boolean;
    connectionCount: number;
    modes: string[];
    createdAt: string;
    lastLoginAt: string | null;
  }>;
  auditLogs: Array<{
    id: string;
    action: string;
    metadata: Record<string, unknown> | null;
    ip_address: string | null;
    created_at: string;
    email: string | null;
    github_login: string | null;
  }>;
}

export default function AdminDashboardPage() {
  const [data, setData] = useState<AdminStatsPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadStats = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/admin/stats');
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to load admin telemetry');
      setData(json);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load admin dashboard');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadStats();
  }, [loadStats]);

  async function updateUser(userId: string, patch: { role?: 'user' | 'admin'; isDisabled?: boolean }) {
    const res = await fetch('/api/admin/users', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId, ...patch }),
    });
    if (res.ok) {
      loadStats();
    } else {
      const j = await res.json().catch(() => ({}));
      alert(j.error || 'Update failed');
    }
  }

  return (
    <div className="min-h-screen bg-[#080a0d] text-slate-100">
      <header className="flex items-center justify-between border-b border-[#1f2733] bg-[#0b0e12] px-6 py-3">
        <div className="flex items-center gap-3">
          <Shield className="h-5 w-5 text-amber-400" />
          <div>
            <h1 className="text-sm font-bold tracking-tight">MEMMIX ADMIN</h1>
            <p className="text-[11px] text-slate-500">Users, encrypted connector adoption & security audit log</p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={loadStats}
            className="flex items-center gap-1.5 border border-[#242c38] bg-[#11161d] px-3 py-1.5 text-xs text-slate-200 hover:border-slate-500"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          <Link
            href="/"
            className="flex items-center gap-1.5 border border-[#242c38] bg-[#11161d] px-3 py-1.5 text-xs text-slate-200 hover:border-amber-500/50"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to Chats
          </Link>
        </div>
      </header>

      <main className="mx-auto max-w-6xl space-y-6 p-6">
        {error && (
          <div className="border border-rose-500/40 bg-rose-500/10 p-4 text-xs text-rose-300">
            {error} — <Link href="/login" className="underline">Sign in as an admin</Link>.
          </div>
        )}

        {data && (
          <>
            {/* KPI Cards */}
            <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
              <div className="border border-[#1f2733] bg-[#0b0e12] p-4">
                <div className="flex items-center justify-between text-xs text-slate-400">
                  <span>Total Users</span>
                  <Users className="h-4 w-4 text-amber-400" />
                </div>
                <div className="mt-2 font-mono text-2xl font-bold">{data.stats.totalUsers}</div>
                <div className="mt-1 font-mono text-[11px] text-slate-500">+{data.stats.signups24h} in last 24h</div>
              </div>

              <div className="border border-[#1f2733] bg-[#0b0e12] p-4">
                <div className="flex items-center justify-between text-xs text-slate-400">
                  <span>Active Users (7d)</span>
                  <Activity className="h-4 w-4 text-emerald-400" />
                </div>
                <div className="mt-2 font-mono text-2xl font-bold">{data.stats.activeUsers7d}</div>
                <div className="mt-1 font-mono text-[11px] text-slate-500">
                  {data.stats.activeSessions} live session(s)
                </div>
              </div>

              <div className="border border-[#1f2733] bg-[#0b0e12] p-4">
                <div className="flex items-center justify-between text-xs text-slate-400">
                  <span>Saved Connectors</span>
                  <Database className="h-4 w-4 text-sky-400" />
                </div>
                <div className="mt-2 font-mono text-2xl font-bold">
                  {data.stats.connectionsByMode.reduce((sum, m) => sum + m.cnt, 0)}
                </div>
                <div className="mt-1 font-mono text-[11px] text-slate-500">
                  {data.stats.connectionsByMode.map((m) => `${m.mode}: ${m.cnt}`).join(' · ') || 'none yet'}
                </div>
              </div>

              <div className="border border-[#1f2733] bg-[#0b0e12] p-4">
                <div className="flex items-center justify-between text-xs text-slate-400">
                  <span>Vault Encryption</span>
                  <Shield className="h-4 w-4 text-amber-400" />
                </div>
                <div className="mt-2 font-mono text-sm font-semibold text-emerald-300">HKDF + AES-256-GCM</div>
                <div className="mt-1 font-mono text-[11px] text-slate-500">
                  {data.stats.disabledUsers} disabled account(s)
                </div>
              </div>
            </div>

            {/* Users Table */}
            <section className="border border-[#1f2733] bg-[#0b0e12]">
              <div className="border-b border-[#1f2733] px-4 py-3 text-xs font-semibold uppercase tracking-wider text-slate-300">
                Registered Users ({data.users.length})
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left font-mono text-xs">
                  <thead className="border-b border-[#1f2733] bg-[#080a0d] text-[11px] text-slate-500">
                    <tr>
                      <th className="px-4 py-2.5">User</th>
                      <th className="px-4 py-2.5">Role</th>
                      <th className="px-4 py-2.5">Connectors</th>
                      <th className="px-4 py-2.5">Last Login</th>
                      <th className="px-4 py-2.5">Joined</th>
                      <th className="px-4 py-2.5 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#171d26]">
                    {data.users.map((u) => (
                      <tr key={u.id} className="hover:bg-[#10141b]">
                        <td className="px-4 py-2.5">
                          <div className="font-sans text-xs font-medium text-slate-100">
                            {u.name || u.githubLogin || u.email}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {u.email || 'no email'} {u.githubLogin ? `· @${u.githubLogin}` : ''}
                          </div>
                        </td>
                        <td className="px-4 py-2.5">
                          <span
                            className={`border px-1.5 py-0.5 text-[10px] ${
                              u.role === 'admin'
                                ? 'border-amber-500/40 bg-amber-500/10 text-amber-300'
                                : 'border-slate-700 text-slate-400'
                            }`}
                          >
                            {u.role}
                          </span>
                          {u.isDisabled && (
                            <span className="ml-1.5 border border-rose-500/40 bg-rose-500/10 px-1.5 py-0.5 text-[10px] text-rose-300">
                              disabled
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-2.5 text-slate-300">
                          {u.connectionCount} {u.modes.length > 0 ? `(${u.modes.join(', ')})` : ''}
                        </td>
                        <td className="px-4 py-2.5 text-slate-400">
                          {u.lastLoginAt ? new Date(u.lastLoginAt).toLocaleString() : 'never'}
                        </td>
                        <td className="px-4 py-2.5 text-slate-500">{new Date(u.createdAt).toLocaleDateString()}</td>
                        <td className="px-4 py-2.5 text-right space-x-2">
                          <button
                            type="button"
                            onClick={() => updateUser(u.id, { role: u.role === 'admin' ? 'user' : 'admin' })}
                            className="border border-[#242c38] px-2 py-1 text-[10px] text-slate-300 hover:border-amber-500/50"
                          >
                            {u.role === 'admin' ? 'Demote' : 'Make Admin'}
                          </button>
                          <button
                            type="button"
                            onClick={() => updateUser(u.id, { isDisabled: !u.isDisabled })}
                            className="border border-[#242c38] px-2 py-1 text-[10px] text-slate-300 hover:border-rose-500/50"
                          >
                            {u.isDisabled ? 'Enable' : 'Disable'}
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            {/* Security Audit Log */}
            <section className="border border-[#1f2733] bg-[#0b0e12]">
              <div className="border-b border-[#1f2733] px-4 py-3 text-xs font-semibold uppercase tracking-wider text-slate-300">
                Recent Security Audit Events
              </div>
              <div className="divide-y divide-[#171d26] font-mono text-[11px]">
                {data.auditLogs.map((log) => (
                  <div key={log.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2">
                    <div className="flex items-center gap-3">
                      <span className="text-amber-300">{log.action}</span>
                      <span className="text-slate-400">{log.email || log.github_login || 'anonymous'}</span>
                      {log.ip_address && <span className="text-slate-600">{log.ip_address}</span>}
                    </div>
                    <span className="text-slate-500">{new Date(log.created_at).toLocaleString()}</span>
                  </div>
                ))}
              </div>
            </section>
          </>
        )}
      </main>
    </div>
  );
}
