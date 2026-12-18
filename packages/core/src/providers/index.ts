import type { MemmixConfig, ProviderAdapter, ProviderDetectionResult, ProviderId } from '../types.js';
import { AntigravityProvider } from './antigravity.js';
import { ClaudeCodeProvider } from './claude-code.js';
import { CodexProvider } from './codex.js';
import { CopilotCliProvider } from './copilot-cli.js';
import { CursorProvider } from './cursor.js';
import { GeminiCliProvider } from './gemini-cli.js';
import { ImportedHistoryProvider } from './imported.js';

export { AntigravityProvider } from './antigravity.js';
export { ClaudeCodeProvider } from './claude-code.js';
export { CodexProvider } from './codex.js';
export { CopilotCliProvider } from './copilot-cli.js';
export { CursorProvider } from './cursor.js';
export { GeminiCliProvider } from './gemini-cli.js';
export { ImportedHistoryProvider } from './imported.js';

export const ALL_PROVIDER_IDS: ProviderId[] = [
  'antigravity',
  'claude-code',
  'codex',
  'cursor',
  'gemini-cli',
  'copilot-cli',
  'chatgpt',
  'claude-web',
];

export function createProviderAdapters(config?: MemmixConfig | null): ProviderAdapter[] {
  return ALL_PROVIDER_IDS.map((id) => getProviderAdapter(id, config));
}

export function getProviderAdapter(provider: ProviderId, config?: MemmixConfig | null): ProviderAdapter {
  const custom = config?.providers?.[provider]?.customPath;
  switch (provider) {
    case 'antigravity':
      return new AntigravityProvider(custom);
    case 'claude-code':
      return new ClaudeCodeProvider(custom);
    case 'codex':
      return new CodexProvider(custom);
    case 'cursor':
      return new CursorProvider(custom);
    case 'gemini-cli':
      return new GeminiCliProvider(custom);
    case 'copilot-cli':
      return new CopilotCliProvider(custom);
    case 'chatgpt':
      return new ImportedHistoryProvider('chatgpt', custom);
    case 'claude-web':
      return new ImportedHistoryProvider('claude-web', custom);
  }
}

export async function detectAllProviders(config?: MemmixConfig | null): Promise<ProviderDetectionResult[]> {
  const adapters = createProviderAdapters(config);
  return Promise.all(adapters.map((a) => a.detect()));
}
