import type { MetadataRoute } from 'next';

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'Memmix — Unified AI Coding Conversation Archive',
    short_name: 'Memmix',
    description:
      'Sync, redact, search, and hand off AI coding conversations across Antigravity, Claude Code, and OpenAI Codex.',
    start_url: '/dashboard',
    display: 'standalone',
    background_color: '#080a0d',
    theme_color: '#f59e0b',
    icons: [
      {
        src: '/icon.svg',
        sizes: 'any',
        type: 'image/svg+xml',
      },
      {
        src: '/apple-icon',
        sizes: '180x180',
        type: 'image/png',
      },
    ],
  };
}
