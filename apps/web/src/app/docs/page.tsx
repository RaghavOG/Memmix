import type { Metadata } from 'next';
import { DocsClient } from '@/components/DocsClient';

export const metadata: Metadata = {
  title: 'Documentation & CLI Command Reference',
  description:
    'Complete Memmix CLI documentation for Node.js and Python: sync Antigravity, Claude Code, and OpenAI Codex chats to GitHub, MongoDB, or PostgreSQL and hand off sessions across AI agents.',
  alternates: {
    canonical: '/docs',
  },
  openGraph: {
    title: 'Memmix Documentation & CLI Reference',
    description:
      'Step-by-step setup, all 13 CLI commands, AI agent setup prompt (/llm.txt), and cross-provider handoff guide.',
    url: 'https://memmix.raghavsingla.tech/docs',
  },
};

const HOWTO_JSON_LD = {
  '@context': 'https://schema.org',
  '@type': 'HowTo',
  name: 'How to sync Antigravity, Claude Code, and OpenAI Codex conversations across devices with Memmix',
  description:
    'Install the Memmix CLI, select your AI coding providers and storage destination (GitHub, MongoDB, or PostgreSQL), and view or hand off conversations across agents.',
  author: {
    '@type': 'Person',
    name: 'Raghav Singla',
    url: 'https://raghavsingla.tech',
  },
  step: [
    {
      '@type': 'HowToStep',
      name: 'Install Memmix CLI',
      text: 'Install the Node.js CLI via `npm install -g memmix` or the Python CLI via `pip install memmix`.',
    },
    {
      '@type': 'HowToStep',
      name: 'Initialize providers and storage',
      text: 'Run `memmix init` to auto-detect Antigravity, Claude Code, and Codex, label your device/accounts, and connect GitHub, MongoDB, or PostgreSQL.',
    },
    {
      '@type': 'HowToStep',
      name: 'Sync and open the web dashboard',
      text: 'Run `memmix sync` to redact secrets and upload changed chats, then run `memmix open` to browse at https://memmix.raghavsingla.tech/dashboard.',
    },
  ],
};

export default function DocsPage() {
  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(HOWTO_JSON_LD) }}
      />
      <DocsClient />
    </>
  );
}
