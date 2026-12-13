const SECRET_PATTERNS: Array<{ name: string; regex: RegExp; replacement: string }> = [
  // OpenAI / Anthropic / Stripe-like keys
  { name: 'openai-key', regex: /\bsk-(?:proj-|svcacct-|ant-api\d+-)?[A-Za-z0-9_-]{20,}\b/g, replacement: '[REDACTED:API_KEY]' },
  // GitHub tokens
  { name: 'github-token', regex: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/g, replacement: '[REDACTED:GITHUB_TOKEN]' },
  { name: 'github-pat', regex: /\bgithub_pat_[A-Za-z0-9_]{20,}\b/g, replacement: '[REDACTED:GITHUB_PAT]' },
  // Google API keys
  { name: 'google-api-key', regex: /\bAIza[0-9A-Za-z\-_]{30,}\b/g, replacement: '[REDACTED:GOOGLE_KEY]' },
  // AWS Access Keys
  { name: 'aws-access-key', regex: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g, replacement: '[REDACTED:AWS_KEY]' },
  // Slack / Discord / npm / HuggingFace / Neon / Supabase / Resend / xAI tokens
  { name: 'slack-token', regex: /\bxox[baprs]-[0-9A-Za-z-]{10,}\b/g, replacement: '[REDACTED:SLACK_TOKEN]' },
  { name: 'hf-token', regex: /\bhf_[A-Za-z0-9]{20,}\b/g, replacement: '[REDACTED:HF_TOKEN]' },
  { name: 'npm-token', regex: /\bnpm_[A-Za-z0-9]{20,}\b/g, replacement: '[REDACTED:NPM_TOKEN]' },
  { name: 'pypi-token', regex: /\bpypi-[A-Za-z0-9\-_]{20,}\b/g, replacement: '[REDACTED:PYPI_TOKEN]' },
  { name: 'neon-token', regex: /\bnpg_[A-Za-z0-9]{10,}\b/g, replacement: '[REDACTED:NEON_SECRET]' },
  { name: 'supabase-token', regex: /\bsbp_[A-Za-z0-9]{20,}\b/g, replacement: '[REDACTED:SUPABASE_TOKEN]' },
  { name: 'resend-key', regex: /\bre_[A-Za-z0-9_]{20,}\b/g, replacement: '[REDACTED:RESEND_KEY]' },
  { name: 'xai-key', regex: /\bxai-[A-Za-z0-9]{20,}\b/g, replacement: '[REDACTED:XAI_KEY]' },
  // Database connection strings with embedded password
  {
    name: 'db-uri-password',
    regex: /\b((?:mongodb(?:\+srv)?|postgres(?:ql)?|mysql|redis):\/\/[^:\s/@]+:)([^@\s/]+)(@[^\s'"]+)/gi,
    replacement: '$1[REDACTED:PASSWORD]$3',
  },
  // Authorization Bearer headers
  {
    name: 'bearer-token',
    regex: /(\bAuthorization\s*:\s*Bearer\s+)[A-Za-z0-9\-._~+/]+=*/gi,
    replacement: '$1[REDACTED:BEARER]',
  },
  // Private keys
  {
    name: 'private-key',
    regex: /-----BEGIN (?:RSA |EC |OPENSSH |PGP )?PRIVATE KEY-----[\s\S]*?-----END (?:RSA |EC |OPENSSH |PGP )?PRIVATE KEY-----/g,
    replacement: '[REDACTED:PRIVATE_KEY]',
  },
  // .env-style sensitive assignments
  {
    name: 'env-secret',
    regex: /^([A-Z0-9_]*(?:SECRET|TOKEN|PASSWORD|PASSWD|API_KEY|ACCESS_KEY|PRIVATE_KEY|AUTH_KEY|CLIENT_SECRET|MASTER_KEY|COOKIE_SECRET|DATABASE_URL|POSTGRES_URL|MONGODB_URI)[A-Z0-9_]*\s*=\s*)(['"]?)([^\r\n'"]{8,})\2$/gm,
    replacement: '$1[REDACTED:ENV_SECRET]',
  },
];

export function redactSecrets(input: string): string {
  if (!input) return input;
  let result = input;
  for (const rule of SECRET_PATTERNS) {
    result = result.replace(rule.regex, rule.replacement);
  }
  return result;
}

export function truncateOutput(input: string, maxBytes = 65_536): string {
  if (!input) return input;
  const buf = Buffer.from(input, 'utf8');
  if (buf.byteLength <= maxBytes) return input;
  const truncated = buf.subarray(0, maxBytes).toString('utf8');
  return `${truncated}\n\n... [TRUNCATED by Memmix: ${buf.byteLength - maxBytes} bytes omitted]`;
}

export function sanitizeText(input: string, options: { redact: boolean; maxBytes?: number }): string {
  let out = input;
  if (options.redact) {
    out = redactSecrets(out);
  }
  if (options.maxBytes && options.maxBytes > 0) {
    out = truncateOutput(out, options.maxBytes);
  }
  return out;
}
