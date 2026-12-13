import path from 'node:path';
import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  transpilePackages: ['@memmix/core'],
  serverExternalPackages: ['mongodb', 'pg'],
  outputFileTracingRoot: path.join(__dirname, '../../'),
  outputFileTracingIncludes: {
    '/llms.txt': ['../../llms.txt'],
    '/llm.txt': ['../../llms.txt'],
  },
};

export default nextConfig;
