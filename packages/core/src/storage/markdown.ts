import type { NormalizedMessage, NormalizedSession } from '../types.js';

export interface MarkdownRenderOptions {
  includeTools?: boolean;
  includeThinking?: boolean;
}

export function renderSessionMarkdown(
  session: NormalizedSession,
  messages: NormalizedMessage[],
  options: MarkdownRenderOptions = {}
): string {
  const includeTools = options.includeTools ?? true;
  const includeThinking = options.includeThinking ?? true;
  const lines: string[] = [];
  lines.push(`# ${session.title}`);
  lines.push('');
  lines.push(`- **Provider:** \`${session.provider}\``);
  lines.push(`- **Device:** \`${session.deviceId}\` (${session.accountLabel})`);
  if (session.projectPath) lines.push(`- **Project:** \`${session.projectPath}\``);
  if (session.gitBranch) lines.push(`- **Branch:** \`${session.gitBranch}\``);
  if (session.modelPrimary) lines.push(`- **Model:** \`${session.modelPrimary}\``);
  lines.push(`- **Started:** ${session.startedAt}`);
  lines.push(`- **Last Active:** ${session.lastMessageAt}`);
  lines.push(
    `- **Tokens:** ${session.totalInputTokens.toLocaleString()} in / ${session.totalOutputTokens.toLocaleString()} out`
  );
  lines.push('');
  lines.push('---');
  lines.push('');

  for (const msg of messages) {
    const label = msg.role.toUpperCase();
    lines.push(`## ${label} · ${msg.createdAt}`);
    if (msg.model) {
      lines.push(`*Model: \`${msg.model}\`*`);
    }
    lines.push('');

    if (includeThinking && msg.thinking) {
      lines.push('<details>');
      lines.push('<summary>Thinking</summary>');
      lines.push('');
      lines.push('```text');
      lines.push(msg.thinking);
      lines.push('```');
      lines.push('</details>');
      lines.push('');
    }

    if (msg.content) {
      lines.push(msg.content);
      lines.push('');
    }

    if (includeTools && msg.toolCalls && msg.toolCalls.length > 0) {
      for (const tc of msg.toolCalls) {
        lines.push('<details>');
        lines.push(`<summary>Tool: <code>${tc.name}</code>${tc.status ? ` (${tc.status})` : ''}</summary>`);
        lines.push('');
        if (tc.input !== undefined) {
          lines.push('**Input:**');
          lines.push('```json');
          lines.push(typeof tc.input === 'string' ? tc.input : JSON.stringify(tc.input, null, 2));
          lines.push('```');
        }
        if (tc.output) {
          lines.push('**Output:**');
          lines.push('```text');
          lines.push(tc.output);
          lines.push('```');
        }
        lines.push('</details>');
        lines.push('');
      }
    }
  }

  return lines.join('\n');
}
