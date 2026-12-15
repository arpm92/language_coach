import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from '../src/server.js';
import { openDb } from '../src/db.js';

const publicDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const good = JSON.stringify({
  corrected: 'Ich bin gegangen.',
  errors: [{ pattern: 'other', wrong: 'habe gegangen', right: 'bin gegangen', explanation: 'gehen uses sein.' }],
  chunks: [],
});

let codexBehaviour = 'ok';
let base, server, db;

before(async () => {
  db = openDb(':memory:');
  server = createServer({
    db,
    publicDir,
    runCodex: async () => {
      if (codexBehaviour === 'fail') throw new Error('Codex failed (exit 1): Not logged in');
      return good;
    },
    codexStatus: async () => ({ ready: codexBehaviour === 'ok', detail: 'fake' }),
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

const post = (p, body) =>
  fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

test('correct via codex saves and returns the result', async () => {
  codexBehaviour = 'ok';
  const r = await post('/api/correct', { text: 'Ich habe gegangen.' });
  assert.equal(r.status, 200);
  const j = await r.json();
  assert.equal(j.mode, 'codex');
  assert.ok(j.id > 0);
  assert.equal(j.result.errors[0].right, 'bin gegangen');
});

test('codex failure falls back with the prompt, not a 500', async () => {
  codexBehaviour = 'fail';
  const r = await post('/api/correct', { text: 'Ich habe gegangen.' });
  assert.equal(r.status, 200);
  const j = await r.json();
  assert.equal(j.mode, 'fallback');
  assert.ok(j.prompt.includes('Ich habe gegangen.'));
  assert.match(j.reason, /logged in/);
});

test('empty and too-long text are rejected with 400', async () => {
  assert.equal((await post('/api/correct', { text: '   ' })).status, 400);
  assert.equal((await post('/api/correct', { text: 'a'.repeat(5001) })).status, 400);
  assert.equal((await post('/api/correct/manual', { text: '', answer: good })).status, 400);
});

test('manual answer with fences is saved; garbage is a 400', async () => {
  const r = await post('/api/correct/manual', { text: 'Ich habe gegangen.', answer: 'Sure:\n```json\n' + good + '\n```' });
  assert.equal(r.status, 200);
  assert.ok((await r.json()).id > 0);
  assert.equal((await post('/api/correct/manual', { text: 'x', answer: 'nope' })).status, 400);
});

test('stats, errors, settings and today endpoints', async () => {
  const stats = await (await fetch(base + '/api/stats')).json();
  assert.ok(stats.byPattern.length >= 1);
  assert.ok('target' in stats && 'measurements' in stats);
  const errs = await (await fetch(base + '/api/errors')).json();
  assert.ok(errs.length >= 1);
  assert.equal((await post('/api/settings', { target: 'gender' })).status, 200);
  assert.equal((await (await fetch(base + '/api/settings')).json()).target, 'gender');
  assert.equal((await post('/api/settings', { target: 'nonsense' })).status, 400);
  assert.equal((await post('/api/today', { date: '2026-12-15', item: 'anki', done: true })).status, 200);
  assert.equal((await (await fetch(base + '/api/today?date=2026-12-15')).json()).items.anki, true);
  assert.equal((await post('/api/today', { date: '2026-12-15', item: 'bad', done: true })).status, 400);
});

test('anki export is UTF-8 TSV attachment', async () => {
  const r = await fetch(base + '/api/anki.tsv');
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-type'), /tab-separated-values; charset=utf-8/);
  assert.match(r.headers.get('content-disposition'), /attachment/);
  assert.ok((await r.text()).includes('\t'));
});

test('status endpoint', async () => {
  codexBehaviour = 'ok';
  const j = await (await fetch(base + '/api/status')).json();
  assert.equal(j.codex.ready, true);
});

test('static files served, path traversal blocked, unknown api 404', async () => {
  assert.equal((await fetch(base + '/')).status, 200);
  assert.equal((await fetch(base + '/..%2fpackage.json')).status, 404);
  assert.equal((await fetch(base + '/%2e%2e/src/server.js')).status, 404);
  assert.equal((await fetch(base + '/api/nope')).status, 404);
});

test('invalid JSON body is a 400', async () => {
  const r = await fetch(base + '/api/correct', { method: 'POST', body: '{bad' });
  assert.equal(r.status, 400);
});
