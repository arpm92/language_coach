// SQLite storage (node:sqlite, no dependencies).
import { DatabaseSync } from 'node:sqlite';

export const CHECKLIST_ITEMS = ['shadowing', 'anki', 'write-first', 'log-sentences'];
export const DEFAULT_START = '2026-12-15';

export function isoWeek(d) {
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const day = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - day); // Thursday decides the year
  const yearStart = new Date(Date.UTC(t.getUTCFullYear(), 0, 1));
  const week = Math.ceil(((t - yearStart) / 86400000 + 1) / 7);
  return `${t.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
}

export function countWords(text) {
  return (String(text).match(/[\p{L}\p{N}]+(?:[-'’][\p{L}\p{N}]+)*/gu) || []).length;
}

const flat = (s) => String(s ?? '').replace(/[\t\r\n]+/g, ' ').trim();

export function openDb(path) {
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS corrections (
      id INTEGER PRIMARY KEY, created TEXT NOT NULL, week TEXT NOT NULL,
      text TEXT NOT NULL, corrected TEXT NOT NULL, words INTEGER NOT NULL, mode TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS errors (
      id INTEGER PRIMARY KEY, correction_id INTEGER NOT NULL, created TEXT NOT NULL,
      pattern TEXT NOT NULL, wrong TEXT, right TEXT, explanation TEXT, exported INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS chunks (
      id INTEGER PRIMARY KEY, correction_id INTEGER NOT NULL, created TEXT NOT NULL,
      phrase TEXT, meaning TEXT, example TEXT, exported INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS checklist (
      date TEXT NOT NULL, item TEXT NOT NULL, done INTEGER NOT NULL, PRIMARY KEY (date, item));
    CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT);
  `);

  const getSetting = (k) => db.prepare('SELECT value FROM settings WHERE key = ?').get(k)?.value ?? null;
  const putSetting = (k, v) =>
    v === null
      ? db.prepare('DELETE FROM settings WHERE key = ?').run(k)
      : db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(k, v);

  function saveCorrection(text, result, mode, now = new Date()) {
    const created = now.toISOString();
    db.exec('BEGIN');
    try {
      const { lastInsertRowid: id } = db
        .prepare('INSERT INTO corrections (created, week, text, corrected, words, mode) VALUES (?, ?, ?, ?, ?, ?)')
        .run(created, isoWeek(now), text, result.corrected, countWords(text), mode);
      const insErr = db.prepare(
        'INSERT INTO errors (correction_id, created, pattern, wrong, right, explanation) VALUES (?, ?, ?, ?, ?, ?)'
      );
      for (const e of result.errors) insErr.run(id, created, e.pattern, e.wrong, e.right, e.explanation);
      const insChunk = db.prepare('INSERT INTO chunks (correction_id, created, phrase, meaning, example) VALUES (?, ?, ?, ?, ?)');
      for (const c of result.chunks) insChunk.run(id, created, c.phrase, c.meaning, c.example);
      db.exec('COMMIT');
      return Number(id);
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  }

  function topPatterns(days, limit) {
    const since = new Date(Date.now() - days * 86400000).toISOString();
    return db
      .prepare('SELECT pattern, COUNT(*) AS count FROM errors WHERE created >= ? GROUP BY pattern ORDER BY count DESC, pattern LIMIT ?')
      .all(since, limit)
      .map((r) => ({ pattern: r.pattern, count: Number(r.count) }));
  }

  function stats(days = 14) {
    const byPattern = topPatterns(days, 100);
    const perWeek = db
      .prepare(
        `SELECT c.week AS week, SUM(c.words) AS words,
                (SELECT COUNT(*) FROM errors e JOIN corrections c2 ON c2.id = e.correction_id WHERE c2.week = c.week) AS errors
         FROM corrections c GROUP BY c.week ORDER BY c.week DESC LIMIT 12`
      )
      .all()
      .map((r) => {
        const words = Number(r.words);
        const errors = Number(r.errors);
        return { week: r.week, words, errors, per100: words ? Math.round((errors / words) * 1000) / 10 : 0 };
      });
    return { byPattern, top3: byPattern.slice(0, 3).map((p) => p.pattern), perWeek };
  }

  function recentErrors(limit = 50) {
    return db
      .prepare('SELECT id, created, pattern, wrong, right, explanation FROM errors ORDER BY id DESC LIMIT ?')
      .all(limit)
      .map((r) => ({ ...r }));
  }

  function ankiTsv(markExported = true) {
    const errs = db.prepare('SELECT id, pattern, wrong, right, explanation FROM errors WHERE exported = 0 ORDER BY id').all();
    const chunks = db.prepare('SELECT id, phrase, meaning, example FROM chunks WHERE exported = 0 ORDER BY id').all();
    const lines = [
      ...errs.map((e) => `${flat(e.wrong)} (${e.pattern})\t${flat(e.right)} — ${flat(e.explanation)}`),
      ...chunks.map((c) => `${flat(c.meaning)}\t${flat(c.phrase)} — ${flat(c.example)}`),
    ];
    if (markExported) {
      db.exec('UPDATE errors SET exported = 1 WHERE exported = 0');
      db.exec('UPDATE chunks SET exported = 1 WHERE exported = 0');
    }
    return lines.length ? lines.join('\n') + '\n' : '';
  }

  function getDay(date) {
    const rows = db.prepare('SELECT item, done FROM checklist WHERE date = ?').all(date);
    const out = Object.fromEntries(CHECKLIST_ITEMS.map((i) => [i, false]));
    for (const r of rows) if (r.item in out) out[r.item] = !!r.done;
    return out;
  }

  function setItem(date, item, done) {
    if (!CHECKLIST_ITEMS.includes(item)) throw new Error(`Unknown checklist item: ${item}`);
    db.prepare(
      'INSERT INTO checklist (date, item, done) VALUES (?, ?, ?) ON CONFLICT(date, item) DO UPDATE SET done = excluded.done'
    ).run(date, item, done ? 1 : 0);
  }

  const getSettings = () => ({ startDate: getSetting('startDate') ?? DEFAULT_START, target: getSetting('target') });
  const setTarget = (pattern) => putSetting('target', pattern || null);
  const currentTarget = () => getSetting('target') ?? topPatterns(14, 1)[0]?.pattern ?? null;

  return { saveCorrection, stats, recentErrors, ankiTsv, getDay, setItem, getSettings, setTarget, currentTarget, close: () => db.close() };
}
