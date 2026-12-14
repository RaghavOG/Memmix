import type { MetadataRoute } from 'next';

const ALLOW_PUBLIC = ['/', '/docs', '/llms.txt', '/llm.txt', '/sitemap.xml'];
const DISALLOW_PRIVATE = ['/dashboard', '/admin', '/login', '/api/'];

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      { userAgent: '*', allow: ALLOW_PUBLIC, disallow: DISALLOW_PRIVATE },
      { userAgent: 'Googlebot', allow: ALLOW_PUBLIC, disallow: DISALLOW_PRIVATE },
      { userAgent: 'Google-Extended', allow: ALLOW_PUBLIC, disallow: DISALLOW_PRIVATE },
      { userAgent: 'Bingbot', allow: ALLOW_PUBLIC, disallow: DISALLOW_PRIVATE },
      { userAgent: 'GPTBot', allow: ALLOW_PUBLIC, disallow: DISALLOW_PRIVATE },
      { userAgent: 'OAI-SearchBot', allow: ALLOW_PUBLIC, disallow: DISALLOW_PRIVATE },
      { userAgent: 'ChatGPT-User', allow: ALLOW_PUBLIC, disallow: DISALLOW_PRIVATE },
      { userAgent: 'PerplexityBot', allow: ALLOW_PUBLIC, disallow: DISALLOW_PRIVATE },
      { userAgent: 'ClaudeBot', allow: ALLOW_PUBLIC, disallow: DISALLOW_PRIVATE },
      { userAgent: 'anthropic-ai', allow: ALLOW_PUBLIC, disallow: DISALLOW_PRIVATE },
      { userAgent: 'Applebot-Extended', allow: ALLOW_PUBLIC, disallow: DISALLOW_PRIVATE },
    ],
    sitemap: 'https://memmix.raghavsingla.tech/sitemap.xml',
    host: 'https://memmix.raghavsingla.tech',
  };
}
