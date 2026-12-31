import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { userOwnsInstallation } from '../.tmp-test-gh/github-ownership.js';

test.after(() => {
  fs.rmSync(path.resolve('.tmp-test-gh'), { recursive: true, force: true });
});

const reply = (body, status = 200) => async () => new Response(JSON.stringify(body), { status });
const person = { id: 7, login: 'alice', type: 'User' };
const org = { id: 99, login: 'acme', type: 'Organization' };
const membership = (over) => ({ state: 'active', role: 'admin', organization: { id: 99 }, ...over });

test('a personal installation belongs only to that GitHub user', async () => {
  assert.equal(await userOwnsInstallation(person, 't', reply({ id: 7 })), true);
  assert.equal(await userOwnsInstallation(person, 't', reply({ id: 8 })), false);
});

test('an organisation installation needs an active owner of that organisation', async () => {
  assert.equal(await userOwnsInstallation(org, 't', reply(membership())), true);
  assert.equal(await userOwnsInstallation(org, 't', reply(membership({ role: 'member' }))), false);
  assert.equal(await userOwnsInstallation(org, 't', reply(membership({ state: 'pending' }))), false);
  assert.equal(await userOwnsInstallation(org, 't', reply(membership({ organization: { id: 1 } }))), false);
});

test('errors and unknown account types are refused', async () => {
  assert.equal(await userOwnsInstallation(person, 't', reply({ id: 7 }, 401)), false);
  assert.equal(await userOwnsInstallation(org, 't', reply(membership(), 403)), false);
  assert.equal(await userOwnsInstallation({ ...person, type: 'Enterprise' }, 't', reply({ id: 7 })), false);
});
