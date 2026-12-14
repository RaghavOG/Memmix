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
    'Sync, redact, search, and hand off AI coding conversations from Antigravity, Claude Code, and OpenAI Codex across every device into your own GitHub repo, MongoDB, or PostgreSQL database.',
  keywords: [
    'Memmix',
    'AI coding chat sync',
    'Claude Code history backup',
    'Antigravity transcript sync',
    'OpenAI Codex session archive',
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
      'Collect, redact, and sync Antigravity, Claude Code, and Codex chats across laptops to your own GitHub, MongoDB, or PostgreSQL—and hand off sessions between AI agents.',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Memmix — Unified AI Coding Conversation Archive',
    description:
      'Sync Antigravity, Claude Code & Codex chats across devices to your own storage, and hand off threads between agents.',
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
