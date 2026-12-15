import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PATTERNS, buildPrompt, parseResult, RESULT_SCHEMA } from '../src/prompt.js';

const valid = {
  corrected: 'Ich bin gestern gegangen.',
  errors: [{ pattern: 'other', wrong: 'habe gegangen', right: 'bin gegangen', explanation: 'gehen takes sein in the perfect.' }],
  chunks: [{ phrase: 'eine Entscheidung treffen', meaning: 'to make a decision', example: 'Wir müssen heute eine Entscheidung treffen.' }],
};

test('parseResult accepts plain JSON', () => {
  const r = parseResult(JSON.stringify(valid));
  assert.equal(r.corrected, valid.corrected);
  assert.equal(r.errors.length, 1);
  assert.equal(r.chunks.length, 1);
});

test('parseResult accepts fenced JSON with prose around it', () => {
  const raw = 'Here you go:\n```json\n' + JSON.stringify(valid, null, 2) + '\n```\nViel Erfolg!';
  assert.equal(parseResult(raw).corrected, valid.corrected);
});

test('parseResult maps unknown pattern to other', () => {
  const r = parseResult(JSON.stringify({ ...valid, errors: [{ ...valid.errors[0], pattern: 'tense' }] }));
  assert.equal(r.errors[0].pattern, 'other');
});

test('parseResult caps chunks at 3', () => {
  const chunks = Array(5).fill(valid.chunks[0]);
  assert.equal(parseResult(JSON.stringify({ ...valid, chunks })).chunks.length, 3);
});

test('parseResult accepts empty error list', () => {
  const r = parseResult(JSON.stringify({ corrected: 'Alles gut.', errors: [], chunks: [] }));
  assert.deepEqual(r.errors, []);
});

test('parseResult throws on missing corrected', () => {
  assert.throws(() => parseResult(JSON.stringify({ errors: [], chunks: [] })));
});

test('parseResult throws on non-JSON', () => {
  assert.throws(() => parseResult('no json here'));
});

test('buildPrompt includes text, every pattern and the no-invented-errors rule', () => {
  const p = buildPrompt('Ich habe gestern gegangen.');
  assert.ok(p.includes('Ich habe gestern gegangen.'));
  for (const pat of PATTERNS) assert.ok(p.includes(pat), pat);
  assert.ok(p.includes('empty list'));
});

test('buildPrompt mentions the current target when given', () => {
  assert.ok(buildPrompt('Hallo.', 'verb-position').includes('verb-position'));
});

test('RESULT_SCHEMA requires corrected, errors, chunks', () => {
  assert.deepEqual(RESULT_SCHEMA.required.sort(), ['chunks', 'corrected', 'errors']);
});
