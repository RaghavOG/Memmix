import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  decryptUserCredential,
  encryptUserCredential,
  hashPassword,
  maskSecretUri,
  sha256Hex,
  verifyPassword,
} from '../.tmp-test/crypto.js';

test.after(() => {
  fs.rmSync(path.resolve('.tmp-test'), { recursive: true, force: true });
});

test('encryptUserCredential & decryptUserCredential enforce HKDF + AES-256-GCM AAD binding', () => {
  process.env.MEMMIX_MASTER_KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
  const payload = JSON.stringify({ mode: 'postgres', uri: 'postgresql://u:secret@db.example.com/memmix' });
  const blob = encryptUserCredential(payload, 'user-1', 'conn-1');

  const decrypted = decryptUserCredential(blob, 'user-1', 'conn-1');
  assert.equal(decrypted, payload);

  assert.throws(() => decryptUserCredential(blob, 'user-2', 'conn-1'));
  assert.throws(() => decryptUserCredential(blob, 'user-1', 'conn-2'));
});

test('hashPassword and verifyPassword validate scrypt hashes safely', () => {
  const hash = hashPassword('MyStrongPassword!99');
  assert.ok(hash.startsWith('scrypt$'));
  assert.equal(verifyPassword('MyStrongPassword!99', hash), true);
  assert.equal(verifyPassword('WrongPassword!99', hash), false);
});

test('maskSecretUri and sha256Hex protect raw credentials', () => {
  const masked = maskSecretUri('postgresql://admin:SuperSecretPass@db.neon.tech:5432/neondb');
  assert.ok(!masked.includes('SuperSecretPass'));
  assert.ok(masked.includes('****'));
  assert.equal(sha256Hex('abc').length, 64);
});
