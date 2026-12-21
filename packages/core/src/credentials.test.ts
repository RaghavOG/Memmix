import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { getSecret, setSecret } from './credentials.js';

async function withTempHome(fn: (home: string) => Promise<void>): Promise<void> {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'memmix-cred-'));
  const prev = { MEMMIX_HOME: process.env.MEMMIX_HOME, PATH: process.env.PATH, MEMMIX_GITHUB_TOKEN: process.env.MEMMIX_GITHUB_TOKEN };
  process.env.MEMMIX_HOME = home;
  // Hide any OS keychain helper (secret-tool/security) so the file vault is exercised.
  process.env.PATH = path.join(home, 'no-bin');
  delete process.env.MEMMIX_GITHUB_TOKEN;
  try {
    await fn(home);
  } finally {
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    fs.rmSync(home, { recursive: true, force: true });
  }
}

const isPosix = process.platform !== 'win32';

test('file vault uses a random 0600 key, 0700 secrets dir and 0600 vault file', { skip: process.platform === 'win32' }, async () => {
  await withTempHome(async (home) => {
    const info = await setSecret('github_token', 'tok-value-1');
    assert.equal(info.backend, 'encrypted-vault');
    assert.equal(await getSecret('github_token'), 'tok-value-1');

    const secretsDir = path.join(home, 'secrets');
    const keyPath = path.join(secretsDir, 'vault.key');
    const vaultPath = path.join(secretsDir, 'vault.enc.json');
    assert.ok(fs.existsSync(keyPath));
    assert.match(fs.readFileSync(keyPath, 'utf8').trim(), /^[0-9a-f]{64}$/);
    if (isPosix) {
      assert.equal(fs.statSync(secretsDir).mode & 0o777, 0o700);
      assert.equal(fs.statSync(keyPath).mode & 0o777, 0o600);
      assert.equal(fs.statSync(vaultPath).mode & 0o777, 0o600);
    }
    assert.equal(JSON.parse(fs.readFileSync(vaultPath, 'utf8')).v, 2);
  });
});

test('legacy machine-derived vault is decrypted once and re-encrypted with the random key', { skip: process.platform === 'win32' }, async () => {
  await withTempHome(async (home) => {
    const secretsDir = path.join(home, 'secrets');
    fs.mkdirSync(secretsDir, { recursive: true });
    const material = `${os.hostname()}::${os.userInfo().username}::${os.platform()}::memmix-vault-v1`;
    const legacyKey = crypto.scryptSync(material, 'memmix-salt-v1', 32);
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', legacyKey, iv);
    const data = Buffer.concat([cipher.update(JSON.stringify({ mongodb_uri: 'mongodb://legacy' }), 'utf8'), cipher.final()]);
    const vaultPath = path.join(secretsDir, 'vault.enc.json');
    fs.writeFileSync(
      vaultPath,
      JSON.stringify({ iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), data: data.toString('base64') })
    );

    assert.equal(await getSecret('mongodb_uri'), 'mongodb://legacy');
    const migrated = JSON.parse(fs.readFileSync(vaultPath, 'utf8'));
    assert.equal(migrated.v, 2, 'vault re-encrypted with the new key');
    assert.ok(fs.existsSync(path.join(secretsDir, 'vault.key')));
    assert.equal(await getSecret('mongodb_uri'), 'mongodb://legacy');
  });
});

test('an undecryptable vault raises a clear error and is never overwritten', { skip: process.platform === 'win32' }, async () => {
  await withTempHome(async (home) => {
    await setSecret('github_token', 'keep-me');
    const keyPath = path.join(home, 'secrets', 'vault.key');
    const vaultPath = path.join(home, 'secrets', 'vault.enc.json');
    const before = fs.readFileSync(vaultPath, 'utf8');
    // Simulate a lost/mismatched key.
    fs.writeFileSync(keyPath, crypto.randomBytes(32).toString('hex'));

    await assert.rejects(() => getSecret('github_token'), /could not be decrypted/);
    await assert.rejects(() => setSecret('postgres_uri', 'postgres://x'), /could not be decrypted/);
    assert.equal(fs.readFileSync(vaultPath, 'utf8'), before, 'vault left intact');

    fs.writeFileSync(vaultPath, 'not json');
    await assert.rejects(() => getSecret('github_token'), /corrupted/);
  });
});

test('Linux secret-tool receives the secret on stdin and failures fall back to the file vault', { skip: process.platform !== 'linux' }, async () => {
  await withTempHome(async (home) => {
    const binDir = path.join(home, 'no-bin');
    fs.mkdirSync(binDir, { recursive: true });
    const capture = path.join(home, 'capture');
    const script = path.join(binDir, 'secret-tool');
    // Fake secret-tool: records argv and stdin; exit status controlled by a marker file.
    fs.writeFileSync(
      script,
      `#!/bin/sh\nif [ "$1" = "store" ]; then printf '%s\\n' "$*" > "${capture}.argv"; cat > "${capture}.stdin"; if [ -f "${home}/fail" ]; then exit 1; fi; exit 0; fi\nexit 1\n`,
      { mode: 0o755 }
    );
    process.env.PATH = `${binDir}:/bin:/usr/bin`;

    const ok = await setSecret('github_token', 'stdin-secret-123');
    assert.equal(ok.backend, 'linux-secret-service');
    assert.equal(fs.readFileSync(`${capture}.stdin`, 'utf8'), 'stdin-secret-123');
    assert.ok(!fs.readFileSync(`${capture}.argv`, 'utf8').includes('stdin-secret-123'), 'secret never in argv');
    assert.ok(!fs.existsSync(path.join(home, 'secrets', 'vault.enc.json')), 'no vault write on success');

    fs.writeFileSync(path.join(home, 'fail'), '1');
    const fallback = await setSecret('github_token', 'vault-secret-456');
    assert.equal(fallback.backend, 'encrypted-vault');
    assert.ok(fs.existsSync(path.join(home, 'secrets', 'vault.enc.json')));
    assert.equal(await getSecret('github_token'), 'vault-secret-456');
  });
});
