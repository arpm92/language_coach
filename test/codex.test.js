import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runCodex, codexStatus } from '../src/codex.js';

const fake = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'fake-codex.js');
const opts = (mode, extra = {}) => ({ bin: process.execPath, binArgs: [fake], env: { FAKE_CODEX: mode }, ...extra });

test('runCodex returns the last message and passes prompt via stdin with a schema file', async () => {
  const out = JSON.parse(await runCodex('Hallo Welt', opts('ok')));
  assert.equal(out.echo, 'Hallo Welt');
  assert.equal(out.schemaOk, true);
  for (const flag of ['exec', '--skip-git-repo-check', '--ephemeral', '--sandbox', 'read-only']) assert.ok(out.args.includes(flag), flag);
});

test('runCodex rejects with stderr on non-zero exit', async () => {
  await assert.rejects(runCodex('x', opts('fail')), /boom/);
});

test('runCodex rejects on timeout and kills the child', async () => {
  const t0 = Date.now();
  await assert.rejects(runCodex('x', opts('sleep', { timeoutMs: 300 })), /timeout/i);
  assert.ok(Date.now() - t0 < 3000);
});

test('runCodex rejects when the binary is missing', async () => {
  await assert.rejects(runCodex('x', { bin: 'definitely-not-a-real-codex-binary' }));
});

test('codexStatus reports ready / not signed in / missing', async () => {
  assert.equal((await codexStatus(opts('ok'))).ready, true);
  const out = await codexStatus(opts('loggedout'));
  assert.equal(out.ready, false);
  assert.equal(out.detail, 'Not logged in'); // WARNING lines are skipped
  assert.equal((await codexStatus({ bin: 'definitely-not-a-real-codex-binary' })).ready, false);
});
