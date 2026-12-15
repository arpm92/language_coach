// SQLite storage v2 (node:sqlite, no dependencies): languages, patterns, corrections,
// stats, checklist, plus cards and practice topics (src/cards.js).
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { GERMAN_PATTERNS, slugify } from './prompt.js';
import { cardsApi } from './cards.js';

export const CHECKLIST_ITEMS = ['shadowing', 'cards', 'practice', 'write-first', 'log-sentences'];
export const SCHEMA_VERSION = 2;
const V1_DEFAULT_START = '2026-12-15';

export function isoWeek(d) {
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const day = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(t.getUTCFullYear(), 0, 1));
  const week = Math.ceil(((t - yearStart) / 86400000 + 1) / 7);
  return `${t.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
}

export function localDate(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function countUnits(text, unit) {
  const s = String(text ?? '');
  if (unit === 'characters') return (s.match(/[\p{L}\p{N}]/gu) || []).length;
  return (s.match(/[\p{L}\p{N}]+(?:[-'’][\p{L}\p{N}]+)*/gu) || []).length;
}

export function defaultUnit(name) {
  return /japan|japon|jap[oó]n|日本|chin|中文|cantonese/i.test(String(name)) ? 'characters' : 'words';
}

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);
  CREATE TABLE IF NOT EXISTS languages (
    id INTEGER PRIMARY KEY, name TEXT NOT NULL, level TEXT NOT NULL, native TEXT NOT NULL,
    explain TEXT NOT NULL, goal TEXT NOT NULL DEFAULT '', unit TEXT NOT NULL,
    start_date TEXT NOT NULL, target_pattern_id INTEGER, created TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS patterns (
    id INTEGER PRIMARY KEY, language_id INTEGER NOT NULL, key TEXT NOT NULL, label TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '', grammar INTEGER NOT NULL DEFAULT 0,
    archived INTEGER NOT NULL DEFAULT 0, position INTEGER NOT NULL DEFAULT 0,
    UNIQUE (language_id, key));
  CREATE TABLE IF NOT EXISTS corrections (
    id INTEGER PRIMARY KEY, language_id INTEGER NOT NULL, created TEXT NOT NULL, week TEXT NOT NULL,
    text TEXT NOT NULL, corrected TEXT NOT NULL, units INTEGER NOT NULL, mode TEXT NOT NULL,
    topic_id INTEGER, structure_used INTEGER, structure_feedback TEXT);
  CREATE TABLE IF NOT EXISTS errors (
    id INTEGER PRIMARY KEY, correction_id INTEGER NOT NULL, language_id INTEGER NOT NULL,
    created TEXT NOT NULL, pattern_id INTEGER NOT NULL, wrong TEXT, right TEXT, explanation TEXT);
  CREATE TABLE IF NOT EXISTS chunks (
    id INTEGER PRIMARY KEY, correction_id INTEGER NOT NULL, language_id INTEGER NOT NULL,
    created TEXT NOT NULL, phrase TEXT, meaning TEXT, example TEXT);
  CREATE TABLE IF NOT EXISTS cards (
    id INTEGER PRIMARY KEY, language_id INTEGER NOT NULL, correction_id INTEGER, kind TEXT NOT NULL,
    front TEXT NOT NULL, back TEXT NOT NULL, pattern_id INTEGER, created TEXT NOT NULL,
    due TEXT, interval_days INTEGER NOT NULL DEFAULT 0, ease REAL NOT NULL DEFAULT 2.5,
    reps INTEGER NOT NULL DEFAULT 0, first_seen TEXT);
  CREATE TABLE IF NOT EXISTS checklist (
    language_id INTEGER NOT NULL, date TEXT NOT NULL, item TEXT NOT NULL, done INTEGER NOT NULL,
    PRIMARY KEY (language_id, date, item));
  CREATE TABLE IF NOT EXISTS topics (
    id INTEGER PRIMARY KEY, language_id INTEGER NOT NULL, pattern_id INTEGER, created TEXT NOT NULL,
    status TEXT NOT NULL, json TEXT NOT NULL);
  CREATE INDEX IF NOT EXISTS errors_lang ON errors (language_id, created);
  CREATE INDEX IF NOT EXISTS cards_lang ON cards (language_id, due);
`;

function isV1(db) {
  const cols = db.prepare("SELECT name FROM pragma_table_info('corrections')").all().map((r) => r.name);
  return cols.length > 0 && !cols.includes('language_id');
}

function backupV1(path) {
  const probe = new DatabaseSync(path);
  const v1 = isV1(probe);
  if (v1) probe.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  probe.close();
  if (v1) fs.copyFileSync(path, `${path}.bak-v1`);
  return v1;
}

export function openDb(path, { now = () => new Date() } = {}) {
  const fileBacked = path !== ':memory:';
  const needsMigration = fileBacked && fs.existsSync(path) && backupV1(path);
  const db = new DatabaseSync(path);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = OFF;');

  const tx = (fn) => {
    db.exec('BEGIN');
    try {
      const r = fn();
      db.exec('COMMIT');
      return r;
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  };

  if (needsMigration) {
    try {
      tx(() => migrateV1(db, now()));
    } catch (e) {
      db.close();
      throw new Error(`Migration from v1 failed, nothing was changed (backup: ${path}.bak-v1): ${e.message}`);
    }
  }
  db.exec(SCHEMA);
  db.prepare("INSERT INTO meta (key, value) VALUES ('schema_version', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(String(SCHEMA_VERSION));

  const one = (sql, ...a) => db.prepare(sql).get(...a);
  const all = (sql, ...a) => db.prepare(sql).all(...a).map((r) => ({ ...r }));
  const run = (sql, ...a) => db.prepare(sql).run(...a);

  // ---------- patterns ----------
  function insertPatterns(langId, list) {
    const ins = db.prepare(
      'INSERT INTO patterns (language_id, key, label, description, grammar, position) VALUES (?, ?, ?, ?, ?, ?)'
    );
    let pos = 0;
    const seen = new Set();
    for (const p of list) {
      const key = slugify(p.key || p.label);
      if (!key || key === 'other' || seen.has(key)) continue;
      seen.add(key);
      ins.run(langId, key, String(p.label || key).trim(), String(p.description || '').trim(), p.grammar ? 1 : 0, pos++);
    }
    ins.run(langId, 'other', 'Other', 'Anything that fits no other pattern', 0, 999);
  }

  const toPattern = (r) => ({ id: Number(r.id), key: r.key, label: r.label, description: r.description, grammar: !!r.grammar, archived: !!r.archived });

  function getPatterns(langId, { includeArchived = false } = {}) {
    return all(
      `SELECT * FROM patterns WHERE language_id = ? ${includeArchived ? '' : 'AND archived = 0'} ORDER BY position, id`,
      langId
    ).map(toPattern);
  }

  function savePatterns(langId, list) {
    return tx(() => {
      const existing = getPatterns(langId, { includeArchived: true });
      const byId = new Map(existing.map((p) => [p.id, p]));
      const byKey = new Map(existing.map((p) => [p.key, p]));
      const keep = new Set();
      let pos = 0;
      for (const p of list) {
        let row = p.id != null ? byId.get(Number(p.id)) : null;
        if (!row) {
          const key = slugify(p.key || p.label);
          if (!key) continue;
          row = byKey.get(key);
          if (!row) {
            const { lastInsertRowid } = run(
              'INSERT INTO patterns (language_id, key, label, description, grammar, position) VALUES (?, ?, ?, ?, ?, ?)',
              langId, key, String(p.label || key).trim(), String(p.description || '').trim(), p.grammar ? 1 : 0, pos++
            );
            keep.add(Number(lastInsertRowid));
            byKey.set(key, { id: Number(lastInsertRowid), key });
            continue;
          }
        }
        if (row.key === 'other') continue;
        run(
          'UPDATE patterns SET label = ?, description = ?, grammar = ?, archived = 0, position = ? WHERE id = ?',
          String(p.label || row.label).trim(), String(p.description ?? row.description ?? '').trim(), p.grammar ? 1 : 0, pos++, row.id
        );
        keep.add(row.id);
      }
      for (const p of existing) {
        if (p.key === 'other') {
          run('UPDATE patterns SET archived = 0, position = 999 WHERE id = ?', p.id);
        } else if (!keep.has(p.id)) {
          run('UPDATE patterns SET archived = 1 WHERE id = ?', p.id);
        }
      }
      const lang = one('SELECT target_pattern_id FROM languages WHERE id = ?', langId);
      if (lang?.target_pattern_id && !keep.has(Number(lang.target_pattern_id))) {
        run('UPDATE languages SET target_pattern_id = NULL WHERE id = ?', langId);
      }
      run("UPDATE topics SET status = 'stale' WHERE language_id = ? AND status = 'ready'", langId);
      return getPatterns(langId);
    });
  }

  const patternIdFor = (langId, key) =>
    Number(
      one('SELECT id FROM patterns WHERE language_id = ? AND key = ? AND archived = 0', langId, key)?.id ??
        one("SELECT id FROM patterns WHERE language_id = ? AND key = 'other'", langId).id
    );

  // ---------- languages ----------
  function toLanguage(r) {
    if (!r) return null;
    const target = r.target_pattern_id ? one('SELECT key FROM patterns WHERE id = ? AND archived = 0', r.target_pattern_id)?.key ?? null : null;
    return {
      id: Number(r.id), name: r.name, level: r.level, native: r.native, explain: r.explain, goal: r.goal,
      unit: r.unit, startDate: r.start_date, target,
    };
  }

  function createLanguage({ name, level, native, explain = 'English', goal = '', unit, patterns = [] }, startDate = localDate(now())) {
    return tx(() => {
      const { lastInsertRowid } = run(
        'INSERT INTO languages (name, level, native, explain, goal, unit, start_date, created) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        String(name).trim(), String(level).trim(), String(native).trim(), String(explain || 'English').trim(), String(goal || '').trim(),
        unit === 'characters' || unit === 'words' ? unit : defaultUnit(name), startDate, now().toISOString()
      );
      const id = Number(lastInsertRowid);
      insertPatterns(id, patterns);
      return id;
    });
  }

  const listLanguages = () => all('SELECT * FROM languages ORDER BY id').map(toLanguage);
  const getLanguage = (id) => toLanguage(one('SELECT * FROM languages WHERE id = ?', id));

  function updateLanguage(id, f) {
    const cur = one('SELECT * FROM languages WHERE id = ?', id);
    if (!cur) return null;
    run(
      'UPDATE languages SET name = ?, level = ?, native = ?, explain = ?, goal = ?, unit = ? WHERE id = ?',
      String(f.name ?? cur.name).trim(), String(f.level ?? cur.level).trim(), String(f.native ?? cur.native).trim(),
      String(f.explain ?? cur.explain).trim(), String(f.goal ?? cur.goal).trim(),
      f.unit === 'characters' || f.unit === 'words' ? f.unit : cur.unit, id
    );
    run("UPDATE topics SET status = 'stale' WHERE language_id = ? AND status = 'ready'", id);
    return getLanguage(id);
  }

  const DATA_TABLES = ['corrections', 'errors', 'chunks', 'cards', 'checklist', 'topics'];

  function resetLanguage(id, today = localDate(now())) {
    tx(() => {
      for (const t of DATA_TABLES) run(`DELETE FROM ${t} WHERE language_id = ?`, id);
      run('UPDATE languages SET target_pattern_id = NULL, start_date = ? WHERE id = ?', today, id);
    });
  }

  function deleteLanguage(id) {
    tx(() => {
      for (const t of [...DATA_TABLES, 'patterns']) run(`DELETE FROM ${t} WHERE language_id = ?`, id);
      run('DELETE FROM languages WHERE id = ?', id);
    });
  }

  // ---------- corrections ----------
  const cards = cardsApi(db, { one, all, run, tx, now });

  function saveCorrection(langId, text, result, mode, extra = {}) {
    const lang = one('SELECT unit FROM languages WHERE id = ?', langId);
    const t = now();
    const created = t.toISOString();
    return tx(() => {
      const { lastInsertRowid } = run(
        `INSERT INTO corrections (language_id, created, week, text, corrected, units, mode, topic_id, structure_used, structure_feedback)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        langId, created, isoWeek(t), text, result.corrected, countUnits(text, lang.unit), mode,
        extra.topicId ?? null,
        typeof result.structureUsed === 'boolean' ? (result.structureUsed ? 1 : 0) : null,
        result.structureFeedback ?? null
      );
      const cid = Number(lastInsertRowid);
      for (const e of result.errors) {
        const pid = patternIdFor(langId, e.pattern);
        const { lastInsertRowid: eid } = run(
          'INSERT INTO errors (correction_id, language_id, created, pattern_id, wrong, right, explanation) VALUES (?, ?, ?, ?, ?, ?, ?)',
          cid, langId, created, pid, e.wrong, e.right, e.explanation
        );
        cards.addCard(langId, cid, 'error', e.wrong, `${e.right} — ${e.explanation}`, pid, created, Number(eid));
      }
      for (const c of result.chunks) {
        run(
          'INSERT INTO chunks (correction_id, language_id, created, phrase, meaning, example) VALUES (?, ?, ?, ?, ?, ?)',
          cid, langId, created, c.phrase, c.meaning, c.example
        );
        cards.addCard(langId, cid, 'chunk', c.meaning, `${c.phrase} — ${c.example}`, null, created);
      }
      return cid;
    });
  }

  function deleteCorrection(langId, cid) {
    tx(() => {
      for (const t of ['errors', 'chunks', 'cards']) run(`DELETE FROM ${t} WHERE language_id = ? AND correction_id = ?`, langId, cid);
      run('DELETE FROM corrections WHERE language_id = ? AND id = ?', langId, cid);
    });
  }

  function topPatterns(langId, days, { grammarOnly = false } = {}) {
    const since = new Date(now().getTime() - days * 86400000).toISOString();
    return all(
      `SELECT p.key AS pattern, p.label AS label, p.grammar AS grammar, p.archived AS archived, COUNT(*) AS count
       FROM errors e JOIN patterns p ON p.id = e.pattern_id
       WHERE e.language_id = ? AND e.created >= ? ${grammarOnly ? 'AND p.grammar = 1 AND p.archived = 0' : ''}
       GROUP BY p.id ORDER BY count DESC, p.position, p.key`,
      langId, since
    ).map((r) => ({ pattern: r.pattern, label: r.label, count: Number(r.count), archived: !!r.archived }));
  }

  function stats(langId, days = 14) {
    const unit = one('SELECT unit FROM languages WHERE id = ?', langId)?.unit ?? 'words';
    const byPattern = topPatterns(langId, days);
    const perWeek = all(
      `SELECT c.week AS week, SUM(c.units) AS units,
         (SELECT COUNT(*) FROM errors e JOIN corrections c2 ON c2.id = e.correction_id WHERE c2.language_id = ? AND c2.week = c.week) AS errors
       FROM corrections c WHERE c.language_id = ? GROUP BY c.week ORDER BY c.week DESC LIMIT 12`,
      langId, langId
    ).map((r) => {
      const units = Number(r.units);
      const errors = Number(r.errors);
      return { week: r.week, units, errors, per100: units ? Math.round((errors / units) * 1000) / 10 : 0 };
    });
    return { byPattern, top3: byPattern.filter((p) => !p.archived).slice(0, 3).map((p) => p.pattern), perWeek, unit };
  }

  function recentErrors(langId, limit = 50) {
    return all(
      `SELECT e.id, e.created, p.key AS pattern, p.label AS label, e.wrong, e.right, e.explanation, e.correction_id
       FROM errors e JOIN patterns p ON p.id = e.pattern_id WHERE e.language_id = ? ORDER BY e.id DESC LIMIT ?`,
      langId, limit
    ).map(({ correction_id, ...r }) => ({ ...r, id: Number(r.id), correctionId: Number(correction_id) }));
  }

  // ---------- targets ----------
  function setTarget(langId, key) {
    const pid = key ? one('SELECT id FROM patterns WHERE language_id = ? AND key = ? AND archived = 0', langId, key)?.id : null;
    if (key && !pid) throw new Error(`Unknown pattern: ${key}`);
    run('UPDATE languages SET target_pattern_id = ? WHERE id = ?', pid ?? null, langId);
    run("UPDATE topics SET status = 'stale' WHERE language_id = ? AND status = 'ready'", langId);
  }

  function currentTarget(langId) {
    return getLanguage(langId)?.target ?? topPatterns(langId, 14).find((p) => !p.archived)?.pattern ?? null;
  }

  function practicePattern(langId) {
    const pats = getPatterns(langId);
    const grammar = pats.filter((p) => p.grammar);
    const target = currentTarget(langId);
    const t = grammar.find((p) => p.key === target);
    if (t) return t;
    const top = topPatterns(langId, 14, { grammarOnly: true })[0];
    if (top) return grammar.find((p) => p.key === top.pattern);
    const pool = grammar.length ? grammar : pats.filter((p) => p.key !== 'other');
    if (!pool.length) return pats.find((p) => p.key === 'other');
    const n = Number(one('SELECT COUNT(*) AS n FROM topics WHERE language_id = ?', langId).n);
    return pool[n % pool.length];
  }

  // ---------- checklist ----------
  function getDay(langId, date) {
    const out = Object.fromEntries(CHECKLIST_ITEMS.map((i) => [i, false]));
    for (const r of all('SELECT item, done FROM checklist WHERE language_id = ? AND date = ?', langId, date)) {
      if (r.item in out) out[r.item] = !!r.done;
    }
    return out;
  }

  function setItem(langId, date, item, done) {
    if (!CHECKLIST_ITEMS.includes(item)) throw new Error(`Unknown checklist item: ${item}`);
    run(
      'INSERT INTO checklist (language_id, date, item, done) VALUES (?, ?, ?, ?) ON CONFLICT(language_id, date, item) DO UPDATE SET done = excluded.done',
      langId, date, item, done ? 1 : 0
    );
  }

  return {
    migratedFromV1: needsMigration,
    createLanguage, listLanguages, getLanguage, updateLanguage, resetLanguage, deleteLanguage,
    getPatterns, savePatterns,
    saveCorrection, deleteCorrection, stats, recentErrors,
    setTarget, currentTarget, practicePattern,
    getDay, setItem,
    ...cards,
    close: () => db.close(),
  };
}

// ---------- v1 -> v2 migration (runs inside a transaction) ----------
function migrateV1(db, now) {
  const get = (sql, ...a) => db.prepare(sql).get(...a);
  const allRows = (sql) => db.prepare(sql).all();
  for (const t of ['corrections', 'errors', 'chunks', 'checklist']) db.exec(`ALTER TABLE ${t} RENAME TO v1_${t}`);
  const hasSettings = !!get("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'settings'");
  const setting = (k) => (hasSettings ? get('SELECT value FROM settings WHERE key = ?', k)?.value ?? null : null);
  db.exec(SCHEMA);

  const start = setting('startDate') ?? V1_DEFAULT_START;
  const { lastInsertRowid } = db
    .prepare('INSERT INTO languages (name, level, native, explain, goal, unit, start_date, created) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run('German', 'B1/B2', 'Spanish', 'English', 'Work emails, Teams messages and meetings at a German insurance/finance company', 'words', start, now.toISOString());
  const lang = Number(lastInsertRowid);
  const insP = db.prepare('INSERT INTO patterns (language_id, key, label, description, grammar, position) VALUES (?, ?, ?, ?, ?, ?)');
  GERMAN_PATTERNS.forEach((p, i) => insP.run(lang, p.key, p.label, p.description, p.grammar ? 1 : 0, p.key === 'other' ? 999 : i));
  const pid = (key) => Number((get('SELECT id FROM patterns WHERE language_id = ? AND key = ?', lang, key) ?? get("SELECT id FROM patterns WHERE language_id = ? AND key = 'other'", lang)).id);

  const target = setting('target');
  if (target) db.prepare('UPDATE languages SET target_pattern_id = ? WHERE id = ?').run(pid(target), lang);

  const insC = db.prepare('INSERT INTO corrections (id, language_id, created, week, text, corrected, units, mode) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
  for (const c of allRows('SELECT * FROM v1_corrections')) insC.run(c.id, lang, c.created, c.week, c.text, c.corrected, c.words, c.mode);
  const insE = db.prepare('INSERT INTO errors (id, correction_id, language_id, created, pattern_id, wrong, right, explanation) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
  const insCard = db.prepare('INSERT INTO cards (language_id, correction_id, kind, front, back, pattern_id, created) VALUES (?, ?, ?, ?, ?, ?, ?)');
  for (const e of allRows('SELECT * FROM v1_errors')) {
    const p = pid(e.pattern);
    insE.run(e.id, e.correction_id, lang, e.created, p, e.wrong, e.right, e.explanation);
    insCard.run(lang, e.correction_id, 'error', e.wrong ?? '', `${e.right ?? ''} — ${e.explanation ?? ''}`, p, e.created);
  }
  const insCh = db.prepare('INSERT INTO chunks (id, correction_id, language_id, created, phrase, meaning, example) VALUES (?, ?, ?, ?, ?, ?, ?)');
  for (const c of allRows('SELECT * FROM v1_chunks')) {
    insCh.run(c.id, c.correction_id, lang, c.created, c.phrase, c.meaning, c.example);
    insCard.run(lang, c.correction_id, 'chunk', c.meaning ?? '', `${c.phrase ?? ''} — ${c.example ?? ''}`, null, c.created);
  }
  const insK = db.prepare('INSERT OR REPLACE INTO checklist (language_id, date, item, done) VALUES (?, ?, ?, ?)');
  for (const k of allRows('SELECT * FROM v1_checklist')) {
    const item = k.item === 'anki' ? 'cards' : k.item;
    if (CHECKLIST_ITEMS.includes(item)) insK.run(lang, k.date, item, k.done);
  }
  for (const t of ['corrections', 'errors', 'chunks', 'checklist']) db.exec(`DROP TABLE v1_${t}`);
  if (hasSettings) db.exec('DROP TABLE settings');
}
