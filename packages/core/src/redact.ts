// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Replacer = string | ((substring: string, ...args: any[]) => string);

const SECRET_PATTERNS: Array<{ name: string; regex: RegExp; replacement: Replacer }> = [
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
  // Stripe secret / restricted / publishable keys
  { name: 'stripe-key', regex: /\b(?:sk|rk|pk)_(?:live|test)_[A-Za-z0-9]{10,}\b/g, replacement: '[REDACTED:STRIPE_KEY]' },
  // JSON Web Tokens
  {
    name: 'jwt',
    regex: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g,
    replacement: '[REDACTED:JWT]',
  },
  // Database connection strings with embedded password (user may be empty, password may contain '/')
  {
    name: 'db-uri-password',
    regex: /\b((?:mongodb(?:\+srv)?|postgres(?:ql)?|mysql|mariadb|rediss?|amqps?):\/\/[^:\s/@]*:)([^\s'"]+)(@[^\s'"@/]+[^\s'"]*)/gi,
    replacement: '$1[REDACTED:PASSWORD]$3',
  },
  // Authorization Bearer headers
  {
    name: 'bearer-token',
    regex: /(\bAuthorization\s*:\s*Bearer\s+)[A-Za-z0-9\-._~+/]+=*/gi,
    replacement: '$1[REDACTED:BEARER]',
  },
  // Bare "Bearer <token>" (token must look like a credential, not a word)
  {
    name: 'bearer-bare',
    regex: /(\b[Bb]earer\s+)(?=[A-Za-z0-9\-._~+/]*[0-9._~+/-])[A-Za-z0-9\-._~+/]{12,}=*/g,
    replacement: '$1[REDACTED:BEARER]',
  },
  // x-api-key headers
  {
    name: 'x-api-key-header',
    regex: /(\bx-api-key\s*:\s*)(?!\[REDACTED)[^\s'",;]+/gi,
    replacement: '$1[REDACTED:API_KEY]',
  },
  // Password in an http(s) URL: https://user:password@host
  {
    name: 'http-uri-password',
    regex: /(\bhttps?:\/\/[^\s/:@'"]{0,128}:)(?!\[REDACTED)(?![$<{])[^\s/@'"]+(@)/gi,
    replacement: '$1[REDACTED:PASSWORD]$2',
  },
  // Command-line flags: --password X, --token=X (value must contain a digit, so placeholders survive)
  {
    name: 'cli-flag-secret',
    regex:
      /((?<![A-Za-z0-9-])--(?:password|passwd|token|secret|api-key|client-secret|access-token|auth-token)(?:=|[ \t]+)["']?)(?!\[REDACTED)(?![$<{-])(?=[^\s"']{0,256}\d)[^\s"']{8,}/gi,
    replacement: '$1[REDACTED:SECRET]',
  },
  // Private keys (also redact an unterminated block to the end of the text)
  {
    name: 'private-key',
    regex:
      /-----BEGIN (?:RSA |EC |DSA |OPENSSH |ENCRYPTED |PGP )?PRIVATE KEY-----[\s\S]*?(?:-----END (?:RSA |EC |DSA |OPENSSH |ENCRYPTED |PGP )?PRIVATE KEY-----|$)/g,
    replacement: '[REDACTED:PRIVATE_KEY]',
  },
  // Inline assignments mid-line, e.g. "run export OPENAI_API_KEY=... then" (UPPER_CASE names only, to avoid prose).
  {
    name: 'inline-env-secret',
    regex:
      /(?<![A-Za-z0-9_])((?:export[ \t]+)?[A-Z][A-Z0-9_]{0,63}(?:KEY|TOKEN|SECRET|PASSWORD|PASSWD|PWD|CREDENTIALS?)[A-Z0-9_]{0,63}=)(?!\[REDACTED)(?!\$)(["']?)(?![0-9.]+(?:[\s"'`;&|]|$))[^\s"'`;&|]{8,}\2/g,
    replacement: '$1$2[REDACTED:ENV_SECRET]$2',
  },
  // .env-style sensitive assignments (optional leading whitespace and `export `)
  {
    name: 'env-secret',
    regex: /^([ \t]*(?:export[ \t]+)?)([A-Za-z_][A-Za-z0-9_.-]{0,127})([ \t]*=[ \t]*)(['"]?)([^\r\n'"]+?)\4[ \t]*$/gm,
    replacement: (match: string, lead: string, name: string, eq: string, q: string, value: string) =>
      isSecretName(name) && isSecretValue(value, true) && (q !== '' || !isCodeReference(value)) ? `${lead}${name}${eq}[REDACTED:ENV_SECRET]` : match,
  },
  // Quoted assignments in code, e.g. const apiKey = "..."
  {
    name: 'quoted-assignment',
    regex: /\b([A-Za-z_][A-Za-z0-9_.-]{0,127})([ \t]*=[ \t]*)(["'])([^"'\s]{8,})\3/g,
    replacement: (match: string, name: string, eq: string, q: string, value: string) =>
      isSecretName(name) && /\d/.test(value) && !/^(?:\[REDACTED|\$)/.test(value)
        ? `${name}${eq}${q}[REDACTED:SECRET]${q}`
        : match,
  },
  // JSON / YAML forms: "api_key": "...", apiKey: ...
  {
    name: 'kv-secret',
    regex: /(["']?)\b([A-Za-z_][A-Za-z0-9_.-]{0,127})\1([ \t]*:[ \t]*)(?:(["'])([^"'\r\n]+)\4|([^\s"',}\]#]+))/g,
    replacement: (
      match: string,
      q1: string,
      name: string,
      sep: string,
      q2: string | undefined,
      quoted: string | undefined,
      bare: string | undefined
    ) => {
      if (!isSecretName(name)) return match;
      const value = quoted ?? bare ?? '';
      if (!isSecretValue(value, quoted !== undefined)) return match;
      if (quoted === undefined && isCodeReference(value)) return match;
      const q = q2 ?? '';
      return `${q1}${name}${q1}${sep}${q}[REDACTED:SECRET]${q}`;
    },
  },
];

const SECRET_NAME_WORDS = new Set([
  'key',
  'token',
  'secret',
  'password',
  'passwd',
  'pwd',
  'credential',
  'credentials',
  'apikey',
  'accesskey',
  'secretkey',
  'privatekey',
  'authkey',
  'masterkey',
  'authtoken',
  'accesstoken',
  'refreshtoken',
  'idtoken',
  'clientsecret',
]);
const NON_SECRET_KEY_PREFIXES = new Set([
  'sort',
  'primary',
  'foreign',
  'cache',
  'partition',
  'group',
  'lookup',
  'idempotency',
  'map',
  'hash',
  'row',
  'unique',
  'composite',
  'public',
  'pub',
  'react',
  'item',
  'list',
]);
const SECRET_FULL_NAMES = new Set(['database_url', 'postgres_url', 'mongodb_uri']);

/** True when an identifier (env var, JSON/YAML key, header) names a credential. */
function isSecretName(name: string): boolean {
  if (SECRET_FULL_NAMES.has(name.toLowerCase())) return true;
  const segments = name
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .toLowerCase()
    .split(/[_.\-]+/)
    .filter(Boolean);
  if (segments.length === 1 && segments[0] === 'key') return false; // bare "key" (UI keys, sort keys, ...)
  return segments.some((seg, i) => {
    if (!SECRET_NAME_WORDS.has(seg)) return false;
    if (seg === 'key' && i > 0 && NON_SECRET_KEY_PREFIXES.has(segments[i - 1])) return false;
    return true;
  });
}

/** True for code such as `getToken(req)` or `config.apiKey`, which names a secret without containing one. */
function isCodeReference(value: string): boolean {
  const v = value.trim().replace(/[;,]+$/, '');
  return /^(?:await )?[A-Za-z_$][\w$.]{0,127}\(.*\)$/.test(v) || /^[A-Za-z_$]+(?:\.[A-Za-z_$]+)+$/.test(v);
}

/** True when a value looks like a real credential rather than a number, flag, placeholder or plain word. */
function isSecretValue(value: string, strongContext: boolean): boolean {
  const v = value.trim();
  if (v.length < 4) return false;
  if (v.startsWith('[REDACTED')) return false;
  if (/^[0-9.]+$/.test(v)) return false;
  if (/^(?:true|false|null|none|undefined|yes|no)$/i.test(v)) return false;
  if (/^\$\{?[A-Za-z_][A-Za-z0-9_]*\}?$/.test(v)) return false; // reference to another variable
  if (strongContext) return true;
  // Unquoted YAML-style values: require something credential-like (digits/symbols) or real length.
  return v.length >= 6 && (/[0-9_\-+/=.]/.test(v) || v.length >= 20);
}

export function redactSecrets(input: string): string {
  if (!input) return input;
  let result = input;
  for (const rule of SECRET_PATTERNS) {
    result = result.replace(rule.regex, rule.replacement as (substring: string, ...args: string[]) => string);
  }
  return result;
}

/** Deep-redact every string inside a JSON-like value (objects and arrays are copied, not mutated). */
export function redactDeep<T>(value: T): T {
  if (typeof value === 'string') return redactSecrets(value) as unknown as T;
  if (Array.isArray(value)) return value.map((v) => redactDeep(v)) as unknown as T;
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = redactDeep(v);
    }
    return out as T;
  }
  return value;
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
