import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb, isoWeek } from '../src/db.js';

const result2 = {
  corrected: 'Ich bin gestern gegangen, weil ich müde war.',
  errors: [
    { pattern: 'verb-position', wrong: 'weil ich war müde', right: 'weil ich müde war', explanation: 'Verb goes to the end after weil.' },
    { pattern: 'other', wrong: 'habe gegangen', right: 'bin gegangen', explanation: 'gehen uses sein.' },
  ],
  chunks: [{ phrase: 'Rücksprache halten', meaning: 'to consult', example: 'Ich halte kurz Rücksprache mit Julian.' }],
};

test('stats counts patterns from saved errors', () => {
  const db = openDb(':memory:');
  db.saveCorrection('Ich habe gestern gegangen, weil ich war müde.', result2, 'codex');
  const s = db.stats();
  const vp = s.byPattern.find((p) => p.pattern === 'verb-position');
  assert.equal(vp.count, 1);
  assert.equal(s.byPattern.reduce((a, p) => a + p.count, 0), 2);
  assert.equal(s.top3.length, 2);
});

test('correct text with no errors still counts words', () => {
  const db = openDb(':memory:');
  db.saveCorrection('Das ist ein ganz korrekter Satz.', { corrected: 'Das ist ein ganz korrekter Satz.', errors: [], chunks: [] }, 'codex');
  const week = db.stats().perWeek[0];
  assert.equal(week.words, 6);
  assert.equal(week.errors, 0);
  assert.equal(week.per100, 0);
});

test('per100 is errors per 100 words', () => {
  const db = openDb(':memory:');
  db.saveCorrection('eins zwei drei vier', { corrected: 'x', errors: [result2.errors[0]], chunks: [] }, 'manual');
  assert.equal(db.stats().perWeek[0].per100, 25);
});

test('ankiTsv: one line per card, tabs/newlines flattened, exported only once', () => {
  const db = openDb(':memory:');
  const tricky = {
    corrected: 'x',
    errors: [{ pattern: 'gender', wrong: 'der\tSchnittstelle', right: 'die Schnittstelle', explanation: 'Schnittstelle\nis feminine; "ß" stays.' }],
    chunks: [result2.chunks[0]],
  };
  db.saveCorrection('der Schnittstelle', tricky, 'codex');
  const tsv = db.ankiTsv();
  const lines = tsv.trim().split('\n');
  assert.equal(lines.length, 2);
  for (const l of lines) assert.equal(l.split('\t').length, 2);
  assert.ok(tsv.includes('ß'));
  assert.equal(db.ankiTsv(), '');
});

test('currentTarget: manual target wins, else top pattern of last 14 days', () => {
  const db = openDb(':memory:');
  assert.equal(db.currentTarget(), null);
  db.saveCorrection('a b', result2, 'codex');
  db.saveCorrection('a b', { corrected: 'x', errors: [result2.errors[0]], chunks: [] }, 'codex');
  assert.equal(db.currentTarget(), 'verb-position');
  db.setTarget('gender');
  assert.equal(db.currentTarget(), 'gender');
  db.setTarget(null);
  assert.equal(db.currentTarget(), 'verb-position');
});

test('checklist round-trips per day', () => {
  const db = openDb(':memory:');
  db.setItem('2026-12-15', 'anki', true);
  assert.deepEqual(db.getDay('2026-12-15'), { shadowing: false, anki: true, 'write-first': false, 'log-sentences': false });
  db.setItem('2026-12-15', 'anki', false);
  assert.equal(db.getDay('2026-12-15').anki, false);
  assert.throws(() => db.setItem('2026-12-15', 'nope', true));
});

test('default settings', () => {
  const db = openDb(':memory:');
  assert.equal(db.getSettings().startDate, '2026-12-15');
});

test('recentErrors returns newest first', () => {
  const db = openDb(':memory:');
  db.saveCorrection('a', { corrected: 'x', errors: [result2.errors[1]], chunks: [] }, 'codex');
  db.saveCorrection('b', { corrected: 'x', errors: [result2.errors[0]], chunks: [] }, 'codex');
  assert.equal(db.recentErrors(1)[0].pattern, 'verb-position');
});

test('isoWeek', () => {
  assert.equal(isoWeek(new Date('2026-12-15T12:00:00Z')), '2026-W51');
  assert.equal(isoWeek(new Date('2027-01-01T12:00:00Z')), '2026-W53');
});
