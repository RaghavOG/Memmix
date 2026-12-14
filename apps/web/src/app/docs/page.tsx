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
    type: 'article',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Memmix Documentation & CLI Command Reference',
    description:
      'Node.js & Python CLI setup, GitHub App / DB sync, and compaction-aware cross-agent handoff.',
  },
};

const DOCS_JSON_LD = {
  '@context': 'https://schema.org',
  '@graph': [
    {
      '@type': 'TechArticle',
      headline: 'Memmix CLI Documentation & Command Reference (Node.js & Python)',
      description:
        'Complete guide to syncing Antigravity, Claude Code, and OpenAI Codex conversations across devices and running cross-provider handoffs.',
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
