import assert from 'node:assert/strict';
import test from 'node:test';
import { redactSecrets, truncateOutput } from './redact.js';

test('redactSecrets masks API keys, GitHub tokens, and DB passwords', () => {
  const input = [
    'OPENAI_API_KEY=sk-proj-abc1234567890123456789012345',
    'ghp_1234567890abcdef1234567890abcdef1234',
    'postgres://admin:supersecretpass@db.example.com:5432/memmix',
    'mongodb+srv://user:myPass999@cluster0.mongodb.net/memmix',
  ].join('\n');

  const out = redactSecrets(input);
  assert.ok(!out.includes('sk-proj-abc1234567890123456789012345'));
  assert.ok(!out.includes('ghp_1234567890abcdef1234567890abcdef1234'));
  assert.ok(!out.includes('supersecretpass'));
  assert.ok(!out.includes('myPass999'));
  assert.ok(out.includes('[REDACTED:PASSWORD]'));
});

test('truncateOutput respects maxBytes', () => {
  const large = 'a'.repeat(1000);
  const out = truncateOutput(large, 100);
  assert.ok(out.includes('[TRUNCATED by Memmix: 900 bytes omitted]'));
});
