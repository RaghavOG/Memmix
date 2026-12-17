import fs from 'node:fs/promises';
import path from 'node:path';

const FALLBACK_LLMS_TXT = `# Memmix

> Unified, user-owned archive and cross-provider handoff hub for AI coding conversations (Antigravity, Claude Code, OpenAI Codex).
> Website: https://memmix.raghavsingla.tech
> Docs: https://memmix.raghavsingla.tech/docs
> Author: Raghav Singla (https://raghavsingla.tech · https://github.com/RaghavOG · 04raghavsingla28@gmail.com)

## Quick Start
1. Install Node CLI: \`npm install -g memmix\` (or Python CLI: \`pip install memmix\`)
2. Setup: \`memmix init\` (choose GitHub, MongoDB, PostgreSQL, or GitHub + Database)
3. Sync or launch local UI: \`memmix sync\`, \`memmix watch\`, or \`npx memmix serve\` (local 127.0.0.1 Command Center with analytics & search)
4. Cross-provider handoff: \`memmix handoff --from antigravity --to claude-code --launch\` (preserves compaction summaries and all user prompts cleanly without tool/thinking bloat by default; pass \`--include-tools\` / \`--include-thinking\` if needed)
5. Open Web Dashboard: \`memmix open\` (connect via 1-click Read-only GitHub App, Fine-grained PAT, MongoDB URI, or PostgreSQL URI).
`;

export async function getLlmsTxtContent(): Promise<string> {
  const candidates = [
    path.resolve(process.cwd(), 'llms.txt'),
    path.resolve(process.cwd(), '../../llms.txt'),
  ];
  for (const p of candidates) {
    try {
      return await fs.readFile(p, 'utf8');
    } catch {
      // try next path
    }
  }
  return FALLBACK_LLMS_TXT;
}
