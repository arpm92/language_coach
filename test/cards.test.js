import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';

let clock = new Date('2026-12-15T09:00:00');
const tick = (ms) => { clock = new Date(clock.getTime() + ms); };
const fresh = () => {
  clock = new Date('2026-12-15T09:00:00');
  const db = openDb(':memory:', { now: () => clock });
  const id = db.createLanguage({ name: 'German', level: 'B1', native: 'Spanish', patterns: [{ key: 'gender', label: 'Gender', grammar: true }] });
  return { db, id };
};
const res = (n, chunks = 0) => ({
  corrected: 'x',
  errors: Array.from({ length: n }, (_, i) => ({ pattern: 'gender', wrong: `w${i}`, right: `r${i}`, explanation: 'e' })),
  chunks: Array.from({ length: chunks }, (_, i) => ({ phrase: `p${i}`, meaning: `m${i}`, example: 'ex' })),
});

test('a correction with 2 errors and 1 chunk makes 3 new cards', () => {
  const { db, id } = fresh();
  db.saveCorrection(id, 'x', res(2, 1), 'codex');
  const n = db.nextCard(id);
  assert.equal(n.newLeft, 3);
  assert.equal(n.due, 0);
  assert.equal(n.card.kind, 'error');
  assert.equal(n.card.front, 'w0');
  assert.equal(n.card.back, 'r0 — e');
  assert.equal(n.card.pattern, 'gender');
  assert.equal(n.card.isNew, true);
});

test('chunk cards ask the meaning and show the phrase', () => {
  const { db, id } = fresh();
  db.saveCorrection(id, 'x', res(0, 1), 'codex');
  const { card } = db.nextCard(id);
  assert.equal(card.kind, 'chunk');
  assert.equal(card.front, 'm0');
  assert.equal(card.back, 'p0 — ex');
});

test('new cards are capped at 20 per day', () => {
  const { db, id } = fresh();
  db.saveCorrection(id, 'x', res(25), 'codex');
  assert.equal(db.nextCard(id).newLeft, 20);
  for (let i = 0; i < 20; i++) db.reviewCard(id, db.nextCard(id).card.id, 'good');
  const after = db.nextCard(id);
  assert.equal(after.newLeft, 0);
  assert.equal(after.card, null);
  tick(86400000);
  assert.equal(db.nextCard(id).newLeft, 5);
});

test('good moves a card a day ahead; again brings it back after 10 min without using a new slot', () => {
  const { db, id } = fresh();
  db.saveCorrection(id, 'x', res(2), 'codex');
  const first = db.nextCard(id).card;
  db.reviewCard(id, first.id, 'again');
  let n = db.nextCard(id);
  assert.notEqual(n.card.id, first.id);
  assert.equal(n.newLeft, 1);
  db.reviewCard(id, n.card.id, 'good');
  tick(11 * 60000);
  n = db.nextCard(id);
  assert.equal(n.card.id, first.id);
  assert.equal(n.card.isNew, false);
  assert.equal(n.due, 1);
  db.reviewCard(id, first.id, 'again');
  assert.equal(db.nextCard(id).newLeft, 0);
});

test('deleteCard removes it; deleting the correction removes its cards', () => {
  const { db, id } = fresh();
  const c1 = db.saveCorrection(id, 'x', res(1), 'codex');
  db.saveCorrection(id, 'y', res(1), 'codex');
  const card = db.nextCard(id).card;
  assert.equal(db.deleteCard(id, card.id), true);
  assert.equal(db.deleteCard(id, card.id), false);
  assert.equal(db.nextCard(id).newLeft, 1);
  db.deleteCorrection(id, c1 + 1);
  assert.equal(db.nextCard(id).card, null);
});

test('cards belong to their language', () => {
  const { db, id } = fresh();
  const other = db.createLanguage({ name: 'Spanish', level: 'C1', native: 'German' });
  db.saveCorrection(id, 'x', res(1), 'codex');
  assert.equal(db.nextCard(other).card, null);
  assert.equal(db.reviewCard(other, db.nextCard(id).card.id, 'good'), null);
});

test('topics: ready -> current once; stale ones are never promoted; recent texts listed', () => {
  const { db, id } = fresh();
  const pid = db.getPatterns(id)[0].id;
  db.addTopic(id, pid, { topic: 'A', structure: 's' });
  db.addTopic(id, pid, { topic: 'B', structure: 's' });
  assert.equal(db.hasReadyTopic(id, pid), true);
  const t = db.promoteReadyTopic(id, pid);
  assert.equal(t.topic, 'A');
  assert.equal(db.currentTopic(id).id, t.id);
  db.staleTopics(id);
  assert.equal(db.hasReadyTopic(id, pid), false);
  assert.equal(db.promoteReadyTopic(id, pid), null);
  assert.deepEqual(db.recentTopicTexts(id), ['B', 'A']);
  db.setTopicStatus(id, t.id, 'used');
  assert.equal(db.currentTopic(id), null);
});

test('reviewing an old card on a later day does not use a new-card slot', () => {
  const { db, id } = fresh();
  db.saveCorrection(id, 'x', res(41), 'codex');
  for (let i = 0; i < 20; i++) db.reviewCard(id, db.nextCard(id).card.id, 'good');
  tick(86400000 + 60000);
  const n = db.nextCard(id);
  assert.equal(n.due, 20);
  assert.equal(n.newLeft, 20);
  assert.equal(n.card.isNew, false);
  db.reviewCard(id, n.card.id, 'good');
  assert.equal(db.nextCard(id).newLeft, 20);
});

test('a card due later today counts as due (day intervals compare by local day)', () => {
  const { db, id } = fresh();
  clock = new Date('2026-12-15T21:00:00');
  db.saveCorrection(id, 'x', res(1), 'codex');
  db.reviewCard(id, db.nextCard(id).card.id, 'good');
  clock = new Date('2026-12-16T08:00:00');
  const n = db.nextCard(id);
  assert.equal(n.due, 1);
  assert.notEqual(n.card, null);
});

test('an Again card is not due before its 10 minutes', () => {
  const { db, id } = fresh();
  db.saveCorrection(id, 'x', res(1), 'codex');
  db.reviewCard(id, db.nextCard(id).card.id, 'again');
  assert.equal(db.nextCard(id).due, 0);
  tick(10 * 60000);
  assert.equal(db.nextCard(id).due, 1);
});
