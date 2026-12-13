import type { MemmixConfig, ProviderAdapter, ProviderDetectionResult, ProviderId } from '../types.js';
import { AntigravityProvider } from './antigravity.js';
import { ClaudeCodeProvider } from './claude-code.js';
import { CodexProvider } from './codex.js';

export { AntigravityProvider } from './antigravity.js';
export { ClaudeCodeProvider } from './claude-code.js';
export { CodexProvider } from './codex.js';

export function createProviderAdapters(config?: MemmixConfig | null): ProviderAdapter[] {
  return [
    new AntigravityProvider(config?.providers?.antigravity?.customPath),
    new ClaudeCodeProvider(config?.providers?.['claude-code']?.customPath),
    new CodexProvider(config?.providers?.codex?.customPath),
  ];
}

export function getProviderAdapter(provider: ProviderId, config?: MemmixConfig | null): ProviderAdapter {
  switch (provider) {
    case 'antigravity':
      return new AntigravityProvider(config?.providers?.antigravity?.customPath);
    case 'claude-code':
      return new ClaudeCodeProvider(config?.providers?.['claude-code']?.customPath);
    case 'codex':
      return new CodexProvider(config?.providers?.codex?.customPath);
  }
}

export async function detectAllProviders(config?: MemmixConfig | null): Promise<ProviderDetectionResult[]> {
  const adapters = createProviderAdapters(config);
  return Promise.all(adapters.map((a) => a.detect()));
}
