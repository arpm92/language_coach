import { test } from 'node:test';
import assert from 'node:assert/strict';
import { schedule, RATINGS, NEW_CARD } from '../src/srs.js';

const now = new Date('2026-12-15T10:00:00Z');
const mins = (iso) => Math.round((Date.parse(iso) - now.getTime()) / 60000);
const days = (iso) => Math.round((Date.parse(iso) - now.getTime()) / 86400000);

test('RATINGS', () => assert.deepEqual(RATINGS, ['again', 'hard', 'good', 'easy']));

test('first rating uses fixed steps', () => {
  assert.equal(mins(schedule(NEW_CARD, 'again', now).due), 10);
  assert.equal(days(schedule(NEW_CARD, 'hard', now).due), 1);
  assert.equal(days(schedule(NEW_CARD, 'good', now).due), 1);
  assert.equal(days(schedule(NEW_CARD, 'easy', now).due), 4);
});

test('good, good, good -> 1 d, 3 d, 8 d', () => {
  const a = schedule(NEW_CARD, 'good', now);
  const b = schedule(a, 'good', now);
  const c = schedule(b, 'good', now);
  assert.equal(a.interval_days, 1);
  assert.equal(b.interval_days, 3);
  assert.equal(c.interval_days, 8);
  assert.equal(c.reps, 3);
});

test('again after reps resets reps, lowers ease, due in 10 min', () => {
  const card = { interval_days: 8, ease: 2.5, reps: 3 };
  const r = schedule(card, 'again', now);
  assert.equal(r.reps, 0);
  assert.equal(r.ease, 2.3);
  assert.equal(mins(r.due), 10);
});

test('ease never drops below 1.3', () => {
  let c = { interval_days: 5, ease: 1.35, reps: 4 };
  c = schedule(c, 'again', now);
  assert.equal(c.ease, 1.3);
  assert.equal(schedule(c, 'again', now).ease, 1.3);
});

test('hard multiplies by 1.2, easy by ease*1.3 and raises ease', () => {
  const card = { interval_days: 10, ease: 2.5, reps: 3 };
  assert.equal(schedule(card, 'hard', now).interval_days, 12);
  const e = schedule(card, 'easy', now);
  assert.equal(e.interval_days, 33);
  assert.equal(e.ease, 2.65);
});

test('unknown rating throws', () => {
  assert.throws(() => schedule(NEW_CARD, 'meh', now));
});
