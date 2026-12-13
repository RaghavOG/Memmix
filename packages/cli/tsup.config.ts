import { defineConfig } from 'tsup';

export default defineConfig({
  entry: ['src/bin.ts'],
  format: ['esm'],
  target: 'node20',
  platform: 'node',
  clean: true,
  sourcemap: true,
  dts: false,
  noExternal: ['@memmix/core'],
  external: ['mongodb', 'pg', 'chokidar', 'commander', '@clack/prompts', 'picocolors'],
  banner: {
    js: '#!/usr/bin/env node',
  },
});
