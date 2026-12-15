// Cards (spaced repetition) and practice topics, mixed into the store by openDb.
import { schedule, NEW_CARD } from './srs.js';

export const NEW_PER_DAY = 20;

function localDate(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function cardsApi(db, { one, all, run, now }) {
  function addCard(langId, cid, kind, front, back, patternId, created) {
    run(
      'INSERT INTO cards (language_id, correction_id, kind, front, back, pattern_id, created) VALUES (?, ?, ?, ?, ?, ?, ?)',
      langId, cid, kind, front || '', back || '', patternId, created
    );
  }

  const toCard = (r) => {
    if (!r) return null;
    const p = r.pattern_id ? one('SELECT key, label FROM patterns WHERE id = ?', r.pattern_id) : null;
    return { id: Number(r.id), kind: r.kind, front: r.front, back: r.back, pattern: p?.key ?? null, patternLabel: p?.label ?? null, isNew: !r.first_seen };
  };

  // Day intervals are due on their day (any time); "again" cards (interval 0) wait their 10 minutes.
  const DUE = '(first_seen IS NOT NULL AND ((interval_days = 0 AND due <= ?) OR (interval_days > 0 AND due <= ?)))';
  const dueArgs = (t) => {
    const end = new Date(t.getFullYear(), t.getMonth(), t.getDate(), 23, 59, 59, 999);
    return [t.toISOString(), end.toISOString()];
  };

  function counts(langId, t) {
    const today = localDate(t);
    const due = Number(one(`SELECT COUNT(*) AS n FROM cards WHERE language_id = ? AND ${DUE}`, langId, ...dueArgs(t)).n);
    const seenToday = Number(one('SELECT COUNT(*) AS n FROM cards WHERE language_id = ? AND first_seen = ?', langId, today).n);
    const unseen = Number(one('SELECT COUNT(*) AS n FROM cards WHERE language_id = ? AND first_seen IS NULL', langId).n);
    return { due, newLeft: Math.max(0, Math.min(NEW_PER_DAY - seenToday, unseen)) };
  }

  function nextCard(langId, t = now()) {
    const c = counts(langId, t);
    let row = one(`SELECT * FROM cards WHERE language_id = ? AND ${DUE} ORDER BY due, id LIMIT 1`, langId, ...dueArgs(t));
    if (!row && c.newLeft > 0) row = one('SELECT * FROM cards WHERE language_id = ? AND first_seen IS NULL ORDER BY id LIMIT 1', langId);
    return { card: toCard(row), ...c };
  }

  function reviewCard(langId, cardId, rating, t = now()) {
    const row = one('SELECT * FROM cards WHERE language_id = ? AND id = ?', langId, cardId);
    if (!row) return null;
    const s = schedule(row.first_seen ? row : NEW_CARD, rating, t);
    run(
      'UPDATE cards SET due = ?, interval_days = ?, ease = ?, reps = ?, first_seen = COALESCE(first_seen, ?) WHERE id = ?',
      s.due, s.interval_days, s.ease, s.reps, localDate(t), cardId
    );
    return s;
  }

  const deleteCard = (langId, cardId) => run('DELETE FROM cards WHERE language_id = ? AND id = ?', langId, cardId).changes > 0;
  const cardCounts = (langId, t = now()) => counts(langId, t);

  // ---------- practice topics ----------
  const toTopic = (r) => (r ? { id: Number(r.id), patternId: r.pattern_id == null ? null : Number(r.pattern_id), status: r.status, ...JSON.parse(r.json) } : null);

  function addTopic(langId, patternId, topic, status = 'ready') {
    const { lastInsertRowid } = run(
      'INSERT INTO topics (language_id, pattern_id, created, status, json) VALUES (?, ?, ?, ?, ?)',
      langId, patternId, now().toISOString(), status, JSON.stringify(topic)
    );
    return Number(lastInsertRowid);
  }

  const getTopic = (langId, id) => toTopic(one('SELECT * FROM topics WHERE language_id = ? AND id = ?', langId, id));
  const currentTopic = (langId) => toTopic(one("SELECT * FROM topics WHERE language_id = ? AND status = 'current' ORDER BY id DESC LIMIT 1", langId));

  function promoteReadyTopic(langId, patternId) {
    const row = one("SELECT * FROM topics WHERE language_id = ? AND status = 'ready' AND pattern_id = ? ORDER BY id LIMIT 1", langId, patternId);
    if (!row) return null;
    run("UPDATE topics SET status = 'current' WHERE id = ?", row.id);
    return toTopic({ ...row, status: 'current' });
  }

  const hasReadyTopic = (langId, patternId) =>
    !!one("SELECT 1 AS x FROM topics WHERE language_id = ? AND status = 'ready' AND pattern_id = ?", langId, patternId);
  const setTopicStatus = (langId, id, status) => run('UPDATE topics SET status = ? WHERE language_id = ? AND id = ?', status, langId, id);
  const staleTopics = (langId) => run("UPDATE topics SET status = 'stale' WHERE language_id = ? AND status = 'ready'", langId);
  const recentTopicTexts = (langId, n = 10) =>
    all("SELECT json FROM topics WHERE language_id = ? AND status != 'ready' ORDER BY id DESC LIMIT ?", langId, n).map((r) => JSON.parse(r.json).topic);

  return {
    addCard, nextCard, reviewCard, deleteCard, cardCounts,
    addTopic, getTopic, currentTopic, promoteReadyTopic, hasReadyTopic, setTopicStatus, staleTopics, recentTopicTexts,
  };
}
