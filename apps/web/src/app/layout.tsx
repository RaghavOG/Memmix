import type { Metadata } from 'next';
import { JetBrains_Mono, Space_Grotesk } from 'next/font/google';
import './globals.css';

const spaceGrotesk = Space_Grotesk({
  subsets: ['latin'],
  variable: '--font-sans',
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ['latin'],
  variable: '--font-mono',
});

const SITE_URL = 'https://memmix.raghavsingla.tech';

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: {
    default: 'Memmix — Unified Archive & Handoff Hub for AI Coding Conversations',
    template: '%s | Memmix by Raghav Singla',
  },
  description:
    'Sync, redact, search (SQLite FTS5), and hand off AI coding conversations from Antigravity, Claude Code, Codex, Cursor, Gemini CLI, Copilot CLI, and ChatGPT/Claude.ai exports into a SHA-256 local vault, GitHub repo, MongoDB, or PostgreSQL.',
  keywords: [
    'Memmix',
    'AI coding chat sync',
    'Claude Code history backup',
    'Antigravity transcript sync',
    'OpenAI Codex session archive',
    'Cursor chat history backup',
    'Gemini CLI session sync',
    'GitHub Copilot CLI history',
    'ChatGPT export importer',
    'Claude export importer',
    'SQLite FTS5 chat search',
    'memmix serve',
    'cross-provider chat handoff',
    'claude resume converter',
    'Raghav Singla',
  ],
  authors: [{ name: 'Raghav Singla', url: 'https://raghavsingla.tech' }],
  creator: 'Raghav Singla',
  publisher: 'Raghav Singla',
  alternates: {
    canonical: '/',
  },
  openGraph: {
    type: 'website',
    locale: 'en_US',
    url: SITE_URL,
    siteName: 'Memmix',
    title: 'Memmix — One Home for All Your AI Coding Conversations',
    description:
      'Collect, redact, search with SQLite FTS5, and sync Antigravity, Claude Code, Codex, Cursor, Gemini CLI, and Copilot CLI chats—plus ChatGPT/Claude.ai imports—to a SHA-256 vault, GitHub, MongoDB, or PostgreSQL.',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Memmix — Unified AI Coding Conversation Archive',
    description:
      'Sync Antigravity, Claude Code, Codex, Cursor, Gemini CLI & Copilot chats, search in <1ms with SQLite FTS5, and hand off threads between agents.',
    creator: '@RaghavOG',
  },
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      'max-snippet': -1,
      'max-image-preview': 'large',
      'max-video-preview': -1,
    },
  },
  verification: {
    google: process.env.NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION || undefined,
    other: process.env.NEXT_PUBLIC_BING_VERIFICATION
      ? { 'msvalidate.01': process.env.NEXT_PUBLIC_BING_VERIFICATION }
      : undefined,
  },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${spaceGrotesk.variable} ${jetbrainsMono.variable} dark`}>
      <body className="min-h-screen antialiased selection:bg-amber-500/20 selection:text-amber-200">
        {children}
      </body>
    </html>
  );
}
