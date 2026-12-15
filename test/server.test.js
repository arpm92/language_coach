import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from '../src/server.js';
import { openDb } from '../src/db.js';

const publicDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');

// Fake Codex: answers by schema shape; `fail` set makes a kind throw.
function fakeCodex() {
  const state = { fail: new Set(), calls: [], topicN: 0, structureUsed: true, topicDelay: 0 };
  const fn = async (prompt, { schema } = {}) => {
    const kind = schema?.properties?.patterns ? 'patterns' : schema?.properties?.topic ? 'topic' : 'correct';
    state.calls.push({ kind, prompt });
    if (kind === 'topic' && state.topicDelay) await new Promise((r) => setTimeout(r, state.topicDelay));
    if (state.fail.has(kind)) throw new Error(`${kind} down`);
    if (kind === 'patterns') {
      return JSON.stringify({ patterns: [
        { key: 'particles', label: 'Particles', description: 'は/が', grammar: true },
        { key: 'kanji', label: 'Kanji', description: '', grammar: false },
      ] });
    }
    if (kind === 'topic') {
      state.topicN += 1;
      return JSON.stringify({ topic: `Topic ${state.topicN}`, length: '4 sentences', structure: 'S', explanation: 'e', example: 'ex' });
    }
    const out = { corrected: 'fixed', errors: [{ pattern: 'particles', wrong: 'w', right: 'r', explanation: 'e' }], chunks: [] };
    if (schema?.properties?.structureUsed) Object.assign(out, { structureUsed: state.structureUsed, structureFeedback: 'fb' });
    return JSON.stringify(out);
  };
  return { fn, state };
}

async function start() {
  const db = openDb(':memory:');
  const codex = fakeCodex();
  const server = createServer({ db, runCodex: codex.fn, codexStatus: async () => ({ ready: true, detail: 'ok' }), publicDir });
  await new Promise((r) => server.listen(0, r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, p, body) => {
    const res = await fetch(base + p, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, body: await res.json().catch(() => null) };
  };
  return {
    db, codex, server, call,
    get: (p) => call('GET', p),
    post: (p, b = {}) => call('POST', p, b),
    put: (p, b) => call('PUT', p, b),
    close: () => new Promise((r) => server.close(r)),
  };
}

const ja = { name: 'Japanese', level: 'A2', native: 'Spanish', explain: 'English', goal: 'travel' };

async function withJapanese() {
  const t = await start();
  const prop = await t.post('/api/languages/propose', ja);
  const created = await t.post('/api/languages', { ...ja, unit: prop.body.unit, patterns: prop.body.patterns });
  t.lang = created.body;
  t.L = `/api/languages/${created.body.id}`;
  return t;
}

const todayStr = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

test('propose uses Codex, falls back to the default list when it fails', async () => {
  const t = await start();
  const ok = await t.post('/api/languages/propose', ja);
  assert.equal(ok.status, 200);
  assert.equal(ok.body.source, 'codex');
  assert.equal(ok.body.unit, 'characters');
  assert.deepEqual(ok.body.patterns.map((p) => p.key), ['particles', 'kanji', 'other']);
  t.codex.state.fail.add('patterns');
  const fb = await t.post('/api/languages/propose', { ...ja, name: 'Spanish' });
  assert.equal(fb.body.source, 'default');
  assert.match(fb.body.reason, /patterns down/);
  assert.equal(fb.body.unit, 'words');
  assert.equal(fb.body.patterns.at(-1).key, 'other');
  await t.close();
});

test('create and list languages; validation', async () => {
  const t = await withJapanese();
  assert.equal(t.lang.name, 'Japanese');
  const list = await t.get('/api/languages');
  assert.deepEqual(list.body.map((l) => l.name), ['Japanese']);
  assert.equal((await t.post('/api/languages', { ...ja, name: ' ' })).status, 400);
  assert.equal((await t.post('/api/languages', { ...ja, name: 'japanese' })).status, 400);
  await t.close();
});

test('update language and patterns', async () => {
  const t = await withJapanese();
  const up = await t.put(t.L, { level: 'B1' });
  assert.equal(up.body.level, 'B1');
  const pats = (await t.get(`${t.L}/patterns`)).body;
  const saved = await t.put(`${t.L}/patterns`, { patterns: [...pats.filter((p) => p.key !== 'kanji'), { label: 'Counters', grammar: true }] });
  assert.deepEqual(saved.body.map((p) => p.key), ['particles', 'counters', 'other']);
  assert.equal((await t.put(`${t.L}/patterns`, { patterns: 'x' })).status, 400);
  await t.close();
});

test('correct via Codex, with fallback and manual answer', async () => {
  const t = await withJapanese();
  const ok = await t.post(`${t.L}/correct`, { text: '映画が見ました' });
  assert.equal(ok.body.mode, 'codex');
  assert.equal(ok.body.result.errors[0].pattern, 'particles');
  assert.ok(t.codex.state.calls.at(-1).prompt.includes('Japanese'));
  t.codex.state.fail.add('correct');
  const fb = await t.post(`${t.L}/correct`, { text: '映画が見ました' });
  assert.equal(fb.body.mode, 'fallback');
  assert.ok(fb.body.prompt.includes('映画が見ました'));
  const man = await t.post(`${t.L}/correct/manual`, { text: '映画が見ました', answer: JSON.stringify({ corrected: 'x', errors: [], chunks: [] }) });
  assert.equal(man.status, 200);
  assert.equal((await t.post(`${t.L}/correct/manual`, { text: 'x', answer: 'nope' })).status, 400);
  assert.equal((await t.post(`${t.L}/correct`, { text: '' })).status, 400);
  const stats = (await t.get(`${t.L}/stats`)).body;
  assert.equal(stats.unit, 'characters');
  assert.equal(stats.target, 'particles');
  assert.equal(stats.measurements.length, 3);
  await t.close();
});

test('practice: topic, prefetch, new topic, check with structure verdict', async () => {
  const t = await withJapanese();
  const p1 = await t.get(`${t.L}/practice`);
  assert.equal(p1.body.mode, 'codex');
  assert.equal(p1.body.topic.topic, 'Topic 1');
  assert.ok(t.codex.state.calls.find((c) => c.kind === 'topic').prompt.includes('Particles'));
  await t.server.idle();
  assert.equal(t.codex.state.topicN, 2, 'one topic prefetched');
  const same = await t.get(`${t.L}/practice`);
  assert.equal(same.body.topic.id, p1.body.topic.id, 'current topic survives reloads');
  await t.server.idle();
  assert.equal(t.codex.state.topicN, 2, 'no second prefetch while one is ready');
  const p2 = await t.post(`${t.L}/practice/new`);
  assert.equal(p2.body.topic.topic, 'Topic 2', 'prefetched topic is used');
  await t.server.idle();
  const check = await t.post(`${t.L}/practice/check`, { topicId: p2.body.topic.id, text: '週末は映画を見たり本を読んだりしました' });
  assert.equal(check.body.mode, 'codex');
  assert.equal(check.body.result.structureUsed, true);
  assert.equal(check.body.result.structureFeedback, 'fb');
  const corrPrompt = t.codex.state.calls.filter((c) => c.kind === 'correct').at(-1).prompt;
  assert.ok(corrPrompt.includes('Topic 2'));
  assert.equal((await t.get(`${t.L}/today?date=${todayStr()}`)).body.items.practice, true);
  const p3 = await t.get(`${t.L}/practice`);
  assert.notEqual(p3.body.topic.id, p2.body.topic.id, 'checked topic is not served again');
  await t.server.idle();
  await t.close();
});

test('practice: Codex down gives a copy-paste prompt, manual topic and manual check work', async () => {
  const t = await withJapanese();
  t.codex.state.fail.add('topic');
  const fb = await t.get(`${t.L}/practice`);
  assert.equal(fb.status, 200);
  assert.equal(fb.body.mode, 'fallback');
  assert.ok(fb.body.prompt.includes('Japanese'));
  const topic = await t.post(`${t.L}/practice/manual-topic`, {
    patternId: fb.body.patternId,
    answer: JSON.stringify({ topic: 'My room', length: '3 sentences', structure: '～に～があります', explanation: 'e', example: 'x' }),
  });
  assert.equal(topic.body.topic.topic, 'My room');
  assert.equal((await t.post(`${t.L}/practice/manual-topic`, { patternId: fb.body.patternId, answer: 'nope' })).status, 400);
  t.codex.state.fail.add('correct');
  const check = await t.post(`${t.L}/practice/check`, { topicId: topic.body.topic.id, text: '部屋に机があります' });
  assert.equal(check.body.mode, 'fallback');
  assert.ok(check.body.prompt.includes('～に～があります'));
  const man = await t.post(`${t.L}/practice/check-manual`, {
    topicId: topic.body.topic.id, text: '部屋に机があります',
    answer: JSON.stringify({ corrected: 'x', errors: [], chunks: [], structureUsed: true, structureFeedback: 'good' }),
  });
  assert.equal(man.body.result.structureUsed, true);
  assert.equal((await t.post(`${t.L}/practice/check`, { topicId: 9999, text: 'x' })).status, 404);
  await t.server.idle();
  await t.close();
});

test('changing the target discards the prefetched topic', async () => {
  const t = await withJapanese();
  await t.get(`${t.L}/practice`);
  await t.server.idle();
  assert.equal(t.codex.state.topicN, 2);
  await t.put(`${t.L}/patterns`, { patterns: [...(await t.get(`${t.L}/patterns`)).body, { label: 'Counters', grammar: true }] });
  assert.equal((await t.post(`${t.L}/target`, { key: 'counters' })).status, 200);
  assert.equal((await t.post(`${t.L}/target`, { key: 'bogus' })).status, 400);
  const p = await t.post(`${t.L}/practice/new`);
  assert.equal(p.body.topic.topic, 'Topic 3', 'fresh topic, not the stale one');
  assert.ok(t.codex.state.calls.filter((c) => c.kind === 'topic').at(-1).prompt.includes('Counters'));
  await t.server.idle();
  await t.close();
});

test('cards: next, review, delete', async () => {
  const t = await withJapanese();
  await t.post(`${t.L}/correct`, { text: '映画が見ました' });
  const n = await t.get(`${t.L}/cards/next`);
  assert.equal(n.body.newLeft, 1);
  assert.equal(n.body.card.front, 'w');
  assert.equal((await t.post(`${t.L}/cards/${n.body.card.id}/review`, { rating: 'meh' })).status, 400);
  assert.equal((await t.post(`${t.L}/cards/${n.body.card.id}/review`, { rating: 'good' })).status, 200);
  assert.equal((await t.get(`${t.L}/cards/next`)).body.card, null);
  assert.equal((await t.post(`${t.L}/cards/${n.body.card.id}/delete`)).status, 200);
  assert.equal((await t.post(`${t.L}/cards/${n.body.card.id}/delete`)).status, 404);
  await t.close();
});

test('errors list and single correction delete', async () => {
  const t = await withJapanese();
  const c = await t.post(`${t.L}/correct`, { text: '映画が見ました' });
  const errs = await t.get(`${t.L}/errors`);
  assert.equal(errs.body[0].correctionId, c.body.id);
  await t.post(`${t.L}/corrections/${c.body.id}/delete`);
  assert.equal((await t.get(`${t.L}/errors`)).body.length, 0);
  await t.close();
});

test('reset needs the language name; delete removes the language', async () => {
  const t = await withJapanese();
  await t.post(`${t.L}/correct`, { text: '映画が見ました' });
  const bad = await t.post(`${t.L}/reset`, { confirm: 'German' });
  assert.equal(bad.status, 400);
  assert.equal((await t.get(`${t.L}/stats`)).body.byPattern.length, 1);
  const ok = await t.post(`${t.L}/reset`, { confirm: ' japanese ' });
  assert.equal(ok.status, 200);
  assert.equal((await t.get(`${t.L}/stats`)).body.byPattern.length, 0);
  assert.equal((await t.post(`${t.L}/delete`, { confirm: 'nope' })).status, 400);
  assert.equal((await t.post(`${t.L}/delete`, { confirm: 'Japanese' })).status, 200);
  assert.equal((await t.get(`${t.L}/stats`)).status, 404);
  await t.close();
});

test('today checklist per language', async () => {
  const t = await withJapanese();
  const d = todayStr();
  assert.equal((await t.post(`${t.L}/today`, { date: d, item: 'cards', done: true })).body.items.cards, true);
  assert.equal((await t.post(`${t.L}/today`, { date: d, item: 'anki', done: true })).status, 400);
  assert.equal((await t.get(`${t.L}/today?date=bad`)).status, 400);
  await t.close();
});

test('unknown language and old v1 routes give 404; static files and status work', async () => {
  const t = await start();
  assert.equal((await t.get('/api/languages/999/stats')).status, 404);
  assert.equal((await t.post('/api/correct', { text: 'x' })).status, 404);
  assert.equal((await t.get('/api/anki.tsv')).status, 404);
  assert.equal((await t.get('/api/status')).body.codex.ready, true);
  const port = t.server.address().port;
  assert.equal((await fetch(`http://127.0.0.1:${port}/`)).status, 200);
  assert.equal((await fetch(`http://127.0.0.1:${port}/..%2f..%2fpackage.json`)).status, 404);
  await t.close();
});

test('New topic during a running prefetch waits for it instead of a second Codex call', async () => {
  const t = await withJapanese();
  t.codex.state.topicDelay = 150;
  await t.get(`${t.L}/practice`);
  const p2 = await t.post(`${t.L}/practice/new`);
  assert.equal(p2.body.topic.topic, 'Topic 2');
  await t.server.idle();
  assert.equal(t.codex.state.topicN, 3, 'topic 1, prefetched 2, then prefetch 3 — no duplicate');
  await t.close();
});

test('a prefetch still running when settings change is thrown away', async () => {
  const t = await withJapanese();
  t.codex.state.topicDelay = 150;
  await t.get(`${t.L}/practice`);
  await t.put(t.L, { level: 'B1' });
  await t.server.idle();
  const p = await t.post(`${t.L}/practice/new`);
  assert.equal(p.body.topic.topic, 'Topic 3', 'topic 2 was made for the old settings');
  assert.ok(t.codex.state.calls.filter((c) => c.kind === 'topic').at(-1).prompt.includes('B1'));
  await t.server.idle();
  await t.close();
});

test('writes need a JSON content type (no cross-site form posts)', async () => {
  const t = await withJapanese();
  const port = t.server.address().port;
  const res = await fetch(`http://127.0.0.1:${port}${t.L.replace(/^/, '')}/delete`.replace('//api', '/api'), {
    method: 'POST', headers: { 'content-type': 'text/plain' }, body: JSON.stringify({ confirm: 'Japanese' }),
  });
  assert.equal(res.status, 415);
  assert.equal((await t.get('/api/languages')).body.length, 1);
  await t.close();
});
