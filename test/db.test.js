import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openDb, countUnits, defaultUnit, CHECKLIST_ITEMS } from '../src/db.js';
import { GERMAN_PATTERNS } from '../src/prompt.js';

const ja = {
  name: 'Japanese', level: 'A2', native: 'Spanish', explain: 'English', goal: 'travel',
  patterns: [
    { key: 'particles', label: 'Particles', description: '', grammar: true },
    { key: 'politeness', label: 'Politeness', description: '', grammar: true },
    { key: 'kanji', label: 'Kanji', description: '', grammar: false },
  ],
};
const res = (errs, chunks = []) => ({
  corrected: 'x',
  errors: errs.map((pattern) => ({ pattern, wrong: 'w', right: 'r', explanation: 'e' })),
  chunks: chunks.map((phrase) => ({ phrase, meaning: 'm', example: 'ex' })),
});

test('fresh db has no languages; createLanguage stores patterns plus other', () => {
  const db = openDb(':memory:');
  assert.deepEqual(db.listLanguages(), []);
  const id = db.createLanguage(ja);
  const lang = db.getLanguage(id);
  assert.equal(lang.name, 'Japanese');
  assert.equal(lang.unit, 'characters');
  assert.deepEqual(db.getPatterns(id).map((p) => p.key), ['particles', 'politeness', 'kanji', 'other']);
  assert.equal(db.listLanguages().length, 1);
});

test('countUnits and defaultUnit', () => {
  assert.equal(countUnits('今日は映画を見ました。', 'characters'), 10);
  assert.equal(countUnits('Ich bin gestern gegangen.', 'words'), 4);
  assert.equal(defaultUnit('Japanese'), 'characters');
  assert.equal(defaultUnit('Chinese'), 'characters');
  assert.equal(defaultUnit('Spanish'), 'words');
});

test('saveCorrection maps keys, stats count per pattern with label and unit', () => {
  const db = openDb(':memory:');
  const id = db.createLanguage(ja);
  db.saveCorrection(id, '映画が見ました', res(['particles', 'particles', 'nonsense']), 'codex');
  const s = db.stats(id);
  assert.deepEqual(s.byPattern.map((p) => [p.pattern, p.label, p.count]), [['particles', 'Particles', 2], ['other', 'Other', 1]]);
  assert.equal(s.unit, 'characters');
  assert.equal(s.perWeek[0].units, 7);
  assert.equal(s.perWeek[0].errors, 3);
  assert.equal(s.perWeek[0].per100, 42.9);
});

test('languages are isolated', () => {
  const db = openDb(':memory:');
  const a = db.createLanguage(ja);
  const b = db.createLanguage({ ...ja, name: 'Spanish', patterns: [] });
  db.saveCorrection(a, 'x', res(['particles']), 'codex');
  assert.equal(db.stats(b).byPattern.length, 0);
  assert.equal(db.getLanguage(b).unit, 'words');
});

test('renaming a pattern keeps history; removing archives it and target falls back', () => {
  const db = openDb(':memory:');
  const id = db.createLanguage(ja);
  db.saveCorrection(id, 'x', res(['particles', 'kanji', 'kanji']), 'codex');
  db.setTarget(id, 'particles');
  const pats = db.getPatterns(id);
  const renamed = pats.filter((p) => p.key !== 'particles').map((p) => (p.key === 'kanji' ? { ...p, label: 'Kanji & kana' } : p));
  db.savePatterns(id, renamed);
  assert.ok(!db.getPatterns(id).some((p) => p.key === 'particles'));
  assert.ok(db.getPatterns(id, { includeArchived: true }).some((p) => p.key === 'particles' && p.archived));
  const s = db.stats(id);
  assert.equal(s.byPattern.find((p) => p.pattern === 'kanji').label, 'Kanji & kana');
  assert.equal(s.byPattern.find((p) => p.pattern === 'particles').count, 1);
  assert.equal(db.currentTarget(id), 'kanji');
});

test('savePatterns adds new ones and keeps other', () => {
  const db = openDb(':memory:');
  const id = db.createLanguage(ja);
  db.savePatterns(id, [{ label: 'Counters', description: 'つ, 本, 枚', grammar: true }]);
  assert.deepEqual(db.getPatterns(id).map((p) => p.key), ['counters', 'other']);
});

test('practicePattern: grammar target, else top grammar, else rotation', () => {
  const db = openDb(':memory:');
  const id = db.createLanguage(ja);
  const first = db.practicePattern(id).key;
  assert.ok(['particles', 'politeness'].includes(first));
  db.saveCorrection(id, 'x', res(['kanji', 'kanji', 'kanji', 'politeness']), 'codex');
  assert.equal(db.currentTarget(id), 'kanji');
  assert.equal(db.practicePattern(id).key, 'politeness');
  db.setTarget(id, 'particles');
  assert.equal(db.practicePattern(id).key, 'particles');
});

test('checklist per language with v2 items', () => {
  const db = openDb(':memory:');
  const id = db.createLanguage(ja);
  assert.deepEqual(CHECKLIST_ITEMS, ['shadowing', 'cards', 'practice', 'write-first', 'log-sentences']);
  db.setItem(id, '2026-12-15', 'practice', true);
  assert.equal(db.getDay(id, '2026-12-15').practice, true);
  assert.throws(() => db.setItem(id, '2026-12-15', 'anki', true));
});

test('reset clears data and target, restarts start date, keeps settings and patterns', () => {
  const db = openDb(':memory:');
  const id = db.createLanguage(ja);
  db.saveCorrection(id, 'x', res(['particles'], ['p']), 'codex');
  db.setItem(id, '2026-12-15', 'cards', true);
  db.setTarget(id, 'politeness');
  db.resetLanguage(id, '2027-01-10');
  assert.equal(db.stats(id).byPattern.length, 0);
  assert.equal(db.stats(id).perWeek.length, 0);
  assert.equal(db.recentErrors(id).length, 0);
  assert.equal(db.getDay(id, '2026-12-15').cards, false);
  assert.equal(db.getLanguage(id).target, null);
  assert.equal(db.getLanguage(id).startDate, '2027-01-10');
  assert.equal(db.getPatterns(id).length, 4);
});

test('deleteCorrection removes its errors and chunks; deleteLanguage removes everything', () => {
  const db = openDb(':memory:');
  const id = db.createLanguage(ja);
  const c1 = db.saveCorrection(id, 'x', res(['particles'], ['p']), 'codex');
  db.saveCorrection(id, 'y', res(['kanji']), 'codex');
  assert.equal(db.recentErrors(id).find((e) => e.pattern === 'particles').correctionId, c1);
  db.deleteCorrection(id, c1);
  assert.deepEqual(db.recentErrors(id).map((e) => e.pattern), ['kanji']);
  db.deleteLanguage(id);
  assert.equal(db.getLanguage(id), null);
  assert.equal(db.listLanguages().length, 0);
});

// ---- v1 migration ----
function makeV1(file) {
  const v1 = new DatabaseSync(file);
  v1.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE corrections (id INTEGER PRIMARY KEY, created TEXT NOT NULL, week TEXT NOT NULL, text TEXT NOT NULL, corrected TEXT NOT NULL, words INTEGER NOT NULL, mode TEXT NOT NULL);
    CREATE TABLE errors (id INTEGER PRIMARY KEY, correction_id INTEGER NOT NULL, created TEXT NOT NULL, pattern TEXT NOT NULL, wrong TEXT, right TEXT, explanation TEXT, exported INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE chunks (id INTEGER PRIMARY KEY, correction_id INTEGER NOT NULL, created TEXT NOT NULL, phrase TEXT, meaning TEXT, example TEXT, exported INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE checklist (date TEXT NOT NULL, item TEXT NOT NULL, done INTEGER NOT NULL, PRIMARY KEY (date, item));
    CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT);
    INSERT INTO corrections VALUES (1, '2026-12-15T15:00:00.000Z', '2026-W51', 'Gestern ich habe', 'Gestern habe ich', 3, 'codex');
    INSERT INTO errors VALUES (1, 1, '2026-12-15T15:00:00.000Z', 'verb-position', 'ich habe', 'habe ich', 'V2', 0);
    INSERT INTO errors VALUES (2, 1, '2026-12-15T15:00:00.000Z', 'gender', 'der Schnittstelle', 'die Schnittstelle', 'fem', 0);
    INSERT INTO chunks VALUES (1, 1, '2026-12-15T15:00:00.000Z', 'Rücksprache halten', 'consult', 'Ich halte Rücksprache.', 0);
    INSERT INTO checklist VALUES ('2026-12-15', 'anki', 1);
    INSERT INTO checklist VALUES ('2026-12-15', 'shadowing', 1);
    INSERT INTO settings VALUES ('target', 'gender');
  `);
  v1.close();
}

test('v1 database migrates into German with backup, once', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'coach-mig-'));
  const file = path.join(dir, 'coach.db');
  makeV1(file);
  const db = openDb(file);
  assert.equal(db.migratedFromV1, true);
  assert.ok(fs.existsSync(path.join(dir, 'coach.db.bak-v1')));
  const langs = db.listLanguages();
  assert.equal(langs.length, 1);
  const de = langs[0];
  assert.equal(de.name, 'German');
  assert.equal(de.level, 'B1/B2');
  assert.equal(de.native, 'Spanish');
  assert.equal(de.startDate, '2026-12-15');
  assert.equal(de.target, 'gender');
  assert.deepEqual(db.getPatterns(de.id).map((p) => p.key), GERMAN_PATTERNS.map((p) => p.key));
  const s = db.stats(de.id, 100000);
  assert.equal(s.byPattern.reduce((a, p) => a + p.count, 0), 2);
  assert.equal(s.perWeek[0].units, 3);
  assert.equal(db.getDay(de.id, '2026-12-15').cards, true);
  assert.equal(db.getDay(de.id, '2026-12-15').shadowing, true);
  db.close();
  const again = openDb(file);
  assert.equal(again.migratedFromV1, false);
  assert.equal(again.listLanguages().length, 1);
  again.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('an archived pattern key from Codex is stored as other', () => {
  const db = openDb(':memory:');
  const id = db.createLanguage(ja);
  db.savePatterns(id, db.getPatterns(id).filter((p) => p.key !== 'kanji'));
  db.saveCorrection(id, 'x', res(['kanji']), 'codex');
  assert.deepEqual(db.stats(id).byPattern.map((p) => p.pattern), ['other']);
});

test('a failing v1 migration rolls back and leaves v1 data intact; backup holds the data', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'coach-mig-'));
  const file = path.join(dir, 'coach.db');
  makeV1(file);
  const v = new DatabaseSync(file);
  v.exec('CREATE TABLE v1_chunks (x INTEGER)');
  v.close();
  assert.throws(() => openDb(file));
  const after = new DatabaseSync(file);
  assert.equal(after.prepare('SELECT COUNT(*) AS n FROM errors').get().n, 2);
  assert.equal(after.prepare('SELECT COUNT(*) AS n FROM chunks').get().n, 1);
  assert.equal(after.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE name = 'languages'").get().n, 0);
  after.close();
  const bak = new DatabaseSync(path.join(dir, 'coach.db.bak-v1'));
  assert.equal(bak.prepare('SELECT COUNT(*) AS n FROM errors').get().n, 2);
  bak.close();
  fs.rmSync(dir, { recursive: true, force: true });
});
