import assert from 'node:assert/strict';
import test from 'node:test';
import { redactDeep, redactSecrets, truncateOutput } from './redact.js';

test('redactSecrets masks API keys, GitHub tokens, and DB passwords', () => {
  const input = [
    'OPENAI_API_KEY=sk-proj-abc1234567890123456789012345',
    'ghp_1234567890abcdef1234567890abcdef1234',
    'postgres://admin:supersecretpass@db.example.com:5432/memmix',
    'mongodb+srv://user:myPass999@cluster0.mongodb.net/memmix',
    'DATABASE_URL=postgresql://neondb_owner:npg_SecretPass123@ep-cool.neon.tech/neondb',
    'pypi-AgEIcHlwaS5vcmcCJD1234567890abcdef1234567890',
  ].join('\n');

  const out = redactSecrets(input);
  assert.ok(!out.includes('sk-proj-abc1234567890123456789012345'));
  assert.ok(!out.includes('ghp_1234567890abcdef1234567890abcdef1234'));
  assert.ok(!out.includes('supersecretpass'));
  assert.ok(!out.includes('myPass999'));
  assert.ok(!out.includes('npg_SecretPass123'));
  assert.ok(!out.includes('pypi-AgEIcHlwaS5vcmcCJD1234567890abcdef1234567890'));
  assert.ok(out.includes('[REDACTED:PASSWORD]'));
});

test('truncateOutput respects maxBytes', () => {
  const large = 'a'.repeat(1000);
  const out = truncateOutput(large, 100);
  assert.ok(out.includes('[TRUNCATED by Memmix: 900 bytes omitted]'));
});

test('redactSecrets masks Stripe keys and JWTs', () => {
  const stripe = ['sk_live_', 'abcDEF1234567890'].join('');
  const restricted = ['rk_test_', 'ZZZ9876543210abc'].join('');
  const jwt = ['eyJhbGciOiJIUzI1NiJ9', 'eyJzdWIiOiIxMjM0NTY3ODkwIn0', 'SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c'].join('.');
  const out = redactSecrets(`stripe ${stripe} and ${restricted}\ntoken=${jwt}`);
  assert.ok(!out.includes(stripe));
  assert.ok(!out.includes(restricted));
  assert.ok(out.includes('[REDACTED:STRIPE_KEY]'));
  assert.ok(!out.includes(jwt));
});

test('redactSecrets masks env-style assignments with export, whitespace and lowercase names', () => {
  const input = [
    'export AWS_SECRET_ACCESS_KEY=wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
    '  aws_secret_access_key = abcdEFGH1234/xyz',
    'MY_PASSWORD="hunter2!x"',
    'db_pwd=s3cr3tpass',
    'GOOGLE_CREDENTIALS=some-creds-value',
    'MAX_TOKENS=4096',
  ].join('\n');
  const out = redactSecrets(input);
  assert.ok(!out.includes('wJalrXUtnFEMI'));
  assert.ok(!out.includes('abcdEFGH1234'));
  assert.ok(!out.includes('hunter2!x'));
  assert.ok(!out.includes('s3cr3tpass'));
  assert.ok(!out.includes('some-creds-value'));
  assert.ok(out.includes('export AWS_SECRET_ACCESS_KEY=[REDACTED:ENV_SECRET]'));
  assert.ok(out.includes('MAX_TOKENS=4096'), 'numeric values are not secrets');
});

test('redactSecrets masks JSON and YAML key/value forms', () => {
  // Fixture values are built from pieces so secret scanners don't flag test data.
  const json = ['{"api_key": "', 'abc123', 'secretvalue", "name": "demo", "accessToken": "', 'tok-998877"}'].join('');
  const yaml = 'service:\n  apiKey: zyx987-key-value\n  client_secret: "cs_value_123"';
  const out = redactSecrets(`${json}\n${yaml}`);
  assert.ok(!out.includes('abc123secretvalue'));
  assert.ok(!out.includes('tok-998877'));
  assert.ok(!out.includes('zyx987-key-value'));
  assert.ok(!out.includes('cs_value_123'));
  assert.ok(out.includes('"name": "demo"'));
  assert.ok(out.includes('"api_key": "[REDACTED:SECRET]"'));
});

test('redactSecrets masks x-api-key headers and bare Bearer tokens', () => {
  const out = redactSecrets('curl -H "x-api-key: AbCdEf0123456789" -H "Bearer abc.def-1234567890XYZ"');
  assert.ok(!out.includes('AbCdEf0123456789'));
  assert.ok(!out.includes('abc.def-1234567890XYZ'));
  assert.ok(out.includes('[REDACTED:API_KEY]'));
  assert.ok(out.includes('[REDACTED:BEARER]'));
});

test('redactSecrets masks all private key block variants', () => {
  for (const kind of ['', 'RSA ', 'EC ', 'DSA ', 'OPENSSH ', 'ENCRYPTED ']) {
    const block = `-----BEGIN ${kind}PRIVATE KEY-----\nMIIBOgIBAAJBAKj34GkxFhD90vcNLYLInFEX\n-----END ${kind}PRIVATE KEY-----`;
    const out = redactSecrets(`key:\n${block}\nafter`);
    assert.ok(!out.includes('MIIBOgIBAAJBAKj34GkxFhD90vcNLYLInFEX'), `kind=${kind}`);
    assert.ok(out.includes('[REDACTED:PRIVATE_KEY]'));
    assert.ok(out.includes('after'));
  }
});

test('redactSecrets masks connection strings with empty user and slashes in password', () => {
  const out = redactSecrets('redis://:redisPw9@cache.local:6379/0 and postgres://app:pa/ss/word@db.example.com/app');
  assert.ok(!out.includes('redisPw9'));
  assert.ok(!out.includes('pa/ss/word'));
  assert.ok(out.includes('redis://:[REDACTED:PASSWORD]@cache.local:6379/0'));
  assert.ok(out.includes('postgres://app:[REDACTED:PASSWORD]@db.example.com/app'));
});

test('redactSecrets leaves ordinary prose alone (no false positives)', () => {
  const prose = [
    'The token count was 1200 and the password field is required.',
    'Use the secret sauce: patience.',
    'Bearer tokens are sent in headers.',
    'Password: required',
    '{"key": "Enter", "max_tokens": 4096, "tokenizer": "cl100k"}',
    'const token = getToken();',
  ].join('\n');
  assert.equal(redactSecrets(prose), prose);
});

test('redactDeep redacts every string in nested tool inputs without mutating the original', () => {
  const secret = ['ghp_', 'abcdefghijklmnopqrstuvwxyz0123'].join('');
  const input = { command: `git push https://x:${secret}@github.com/a/b`, env: [{ value: secret }], n: 3, ok: true };
  const out = redactDeep(input);
  assert.ok(!JSON.stringify(out).includes(secret));
  assert.equal(out.n, 3);
  assert.equal(out.ok, true);
  assert.ok(JSON.stringify(input).includes(secret), 'original is not mutated');
});

test('redacts inline UPPER_CASE secret assignments mid-line, not numeric limits', () => {
  assert.equal(
    redactSecrets('run `export OPENAI_KEY=zzzz9999yyyy8888` then'),
    'run `export OPENAI_KEY=[REDACTED:ENV_SECRET]` then'
  );
  assert.equal(redactSecrets('set DB_PASSWORD=hunter2hunter2 in .env'), 'set DB_PASSWORD=[REDACTED:ENV_SECRET] in .env');
  assert.equal(redactSecrets('MAX_TOKENS=4096 and TOKEN_LIMIT=20000000'), 'MAX_TOKENS=4096 and TOKEN_LIMIT=20000000');
});

test('redaction stays fast on long pathological words', () => {
  for (const w of ['KEY'.repeat(70000), 'KEY_'.repeat(30000) + '=', 'a.'.repeat(100000) + ':', 'apikey'.repeat(40000) + ':']) {
    const t = Date.now();
    redactSecrets(w);
    assert.ok(Date.now() - t < 2000, `slow redaction on ${w.slice(0, 12)}...`);
  }
});

test('redacts CLI flags, quoted assignments and http URL passwords', () => {
  const v = ['Ab3dEf6h', 'Ij9kLm2n'].join('');
  for (const s of [`--password ${v}`, `--token=${v}`, `const apiKey = "${v}";`, `https://u:${v}@github.com/x.git`]) {
    assert.ok(!redactSecrets(s).includes(v), s);
  }
});

test('leaves code references and placeholders alone', () => {
  const code = [
    'token = getToken(request)',
    'apiKey: config.apiKey,',
    'secret: process.env.SECRET',
    '--password <your-password>',
    '--token $GITHUB_TOKEN',
    'https://user:${TOKEN}@github.com/x.git',
  ].join('\n');
  assert.equal(redactSecrets(code), code);
});
