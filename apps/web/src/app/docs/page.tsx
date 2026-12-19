import type { Metadata } from 'next';
import { DocsClient } from '@/components/DocsClient';

export const metadata: Metadata = {
  title: 'Documentation & CLI Command Reference',
  description:
    'Complete Memmix v0.2.0 CLI documentation for Node.js and Python: sync Antigravity, Claude Code, Codex, Cursor, Gemini CLI, and Copilot CLI chats, import ChatGPT/Claude.ai archives, run memmix serve with SQLite FTS5 search, and verify your SHA-256 vault.',
  alternates: {
    canonical: '/docs',
  },
  openGraph: {
    title: 'Memmix Documentation & CLI Reference',
    description:
      'Step-by-step setup, all 16 CLI commands (including memmix serve, import & vault), AI agent setup prompt (/llm.txt), and cross-provider handoff guide.',
    url: 'https://memmix.raghavsingla.tech/docs',
    type: 'article',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Memmix Documentation & CLI Command Reference',
    description:
      'Node.js & Python CLI setup, local Command Center (memmix serve), SQLite FTS5 search, SHA-256 vault, GitHub App / DB sync, and cross-agent handoff.',
  },
};

const DOCS_JSON_LD = {
  '@context': 'https://schema.org',
  '@graph': [
    {
      '@type': 'TechArticle',
      headline: 'Memmix CLI Documentation & Command Reference (Node.js & Python)',
      description:
        'Complete guide to syncing Antigravity, Claude Code, Codex, Cursor, Gemini CLI, and Copilot CLI conversations, importing ChatGPT/Claude.ai exports, running memmix serve with SQLite FTS5 search, and verifying a SHA-256 append-only vault.',
      url: 'https://memmix.raghavsingla.tech/docs',
      author: {
        '@type': 'Person',
        name: 'Raghav Singla',
        url: 'https://raghavsingla.tech',
        sameAs: ['https://github.com/RaghavOG'],
      },
      publisher: {
        '@type': 'Organization',
        name: 'Memmix',
        url: 'https://memmix.raghavsingla.tech',
      },
    },
    {
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Home', item: 'https://memmix.raghavsingla.tech/' },
        { '@type': 'ListItem', position: 2, name: 'Docs', item: 'https://memmix.raghavsingla.tech/docs' },
      ],
    },
    {
      '@type': 'HowTo',
      name: 'How to sync Antigravity, Claude Code, Codex, Cursor, Gemini CLI, and Copilot CLI conversations with Memmix',
      description:
        'Install the Memmix CLI, select your AI coding providers and storage destination (local SHA-256 vault, GitHub, MongoDB, or PostgreSQL), import ChatGPT/Claude.ai exports, and browse with memmix serve or the web dashboard.',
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
          text: 'Run `memmix init` to auto-detect Antigravity, Claude Code, Codex, Cursor, Gemini CLI, and Copilot CLI, label your device/accounts, and connect GitHub, MongoDB, or PostgreSQL.',
        },
        {
          '@type': 'HowToStep',
          name: 'Sync, import, and search locally or in the web dashboard',
          text: 'Run `memmix sync` to archive into your SHA-256 vault and remote storage, `memmix import` for ChatGPT/Claude.ai archives, and `memmix serve` for the local 127.0.0.1 Command Center with SQLite FTS5 search—or `memmix open` for https://memmix.raghavsingla.tech/dashboard.',
        },
      ],
    },
  ],
};

export default function DocsPage() {
  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(DOCS_JSON_LD) }}
      />
      <DocsClient />
    </>
  );
}
