import type { MetadataRoute } from 'next';

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: '*',
        allow: ['/', '/docs', '/llms.txt', '/llm.txt'],
        disallow: ['/dashboard', '/admin', '/login', '/api/'],
      },
    ],
    sitemap: 'https://memmix.raghavsingla.tech/sitemap.xml',
  };
}
