import { loadKnowledgeConfig } from './sources.js';
import type { KnowledgeStore, Memory } from './store.js';

export interface KnowledgeOverview {
  counts: Record<string, number>;
  lastIndexedAt: string | null;
  folders: Array<{ path: string; type: string; localOnly: boolean }>;
  github: boolean;
  server: string | null;
  pending: Memory[];
  approved: Memory[];
  projects: Array<{
    project: string;
    counts: Record<string, number>;
    updatedAt: string;
    isPrivate: boolean;
    stack: string[];
    memories: number;
  }>;
}

/** Everything the dashboard's Knowledge page shows. */
export async function knowledgeOverview(store: KnowledgeStore): Promise<KnowledgeOverview> {
  const config = await loadKnowledgeConfig();
  const approved = store.memories({ status: 'approved', limit: 200 });
  const stacks = new Map<string, Set<string>>();
  for (const doc of store.listDocs({ kind: 'project' })) {
    const stack = Array.isArray(doc.meta?.stack) ? (doc.meta.stack as string[]) : [];
    const known = stacks.get(doc.project!) ?? new Set<string>();
    for (const s of stack) known.add(s);
    stacks.set(doc.project!, known);
  }
  for (const doc of store.listDocs({ kind: 'github' })) {
    const language = doc.meta?.language;
    if (typeof language !== 'string') continue;
    stacks.set(doc.project!, (stacks.get(doc.project!) ?? new Set<string>()).add(language));
  }
  return {
    counts: store.counts(),
    lastIndexedAt: store.getMeta('lastIndexedAt') ?? null,
    folders: config.folders,
    github: config.github.enabled,
    server: config.server?.url ?? null,
    pending: store.memories({ status: 'pending', limit: 100 }),
    approved,
    projects: store
      .projects()
      .slice(0, 60)
      .map((p) => ({
        ...p,
        stack: [...(stacks.get(p.project) ?? [])],
        memories: approved.filter((m) => m.project === p.project).length,
      })),
  };
}
