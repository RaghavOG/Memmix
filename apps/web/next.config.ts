import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  transpilePackages: ['@memmix/core'],
  serverExternalPackages: ['mongodb', 'pg'],
};

export default nextConfig;
