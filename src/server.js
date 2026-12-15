// HTTP server: static page + JSON API. No dependencies.
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildCorrectionPrompt, parseCorrection, correctionSchema,
  buildPatternPrompt, parsePatterns, patternSchema,
  buildTopicPrompt, parseTopic, topicSchema,
  DEFAULT_PATTERNS, GERMAN_PATTERNS,
} from './prompt.js';
import { openDb, CHECKLIST_ITEMS, defaultUnit, localDate } from './db.js';
import { RATINGS } from './srs.js';
import { runCodex as realRunCodex, codexStatus as realCodexStatus } from './codex.js';

export const MAX_TEXT = 5000;
const MEASUREMENT_WEEKS = [0, 6, 12];

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json',
};

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function send(res, status, body, headers = {}) {
  const isText = typeof body === 'string' || Buffer.isBuffer(body);
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers });
  res.end(isText ? body : JSON.stringify(body));
}

async function readJson(req) {
  let size = 0;
  const parts = [];
  for await (const c of req) {
    size += c.length;
    if (size > 200_000) throw new HttpError(413, 'Request too large');
    parts.push(c);
  }
  try {
    return JSON.parse(Buffer.concat(parts).toString('utf8') || '{}');
  } catch {
    throw new HttpError(400, 'Invalid JSON');
  }
}

function checkText(text) {
  const t = typeof text === 'string' ? text.trim() : '';
  if (!t) throw new HttpError(400, 'Please enter some text.');
  if (t.length > MAX_TEXT) throw new HttpError(400, `Text is too long (max ${MAX_TEXT} characters).`);
  return t;
}

function field(v, name, { required = true, max = 200 } = {}) {
  const t = typeof v === 'string' ? v.trim() : '';
  if (required && !t) throw new HttpError(400, `${name} is required.`);
  if (t.length > max) throw new HttpError(400, `${name} is too long (max ${max}).`);
  return t;
}

const isDate = (d) => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d);
const addDays = (iso, n) => new Date(Date.parse(iso + 'T12:00:00Z') + n * 86400000).toISOString().slice(0, 10);
const sameName = (a, b) => String(a ?? '').trim().toLowerCase() === String(b ?? '').trim().toLowerCase();

export function createServer({ db, runCodex = realRunCodex, codexStatus = realCodexStatus, publicDir, log = () => {} }) {
  const root = path.resolve(publicDir);

  async function serveStatic(urlPath, res) {
    let rel;
    try {
      rel = decodeURIComponent(urlPath);
    } catch {
      throw new HttpError(404, 'Not found');
    }
    if (rel === '/' || rel === '') rel = '/index.html';
    const file = path.resolve(root, '.' + rel);
    if (!file.startsWith(root + path.sep)) throw new HttpError(404, 'Not found');
    let data;
    try {
      data = await fs.readFile(file);
    } catch {
      throw new HttpError(404, 'Not found');
    }
    send(res, 200, data, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-cache' });
  }

  // ---------- helpers ----------
  const inflight = new Map(); // languageId -> prefetch promise
  const generation = new Map(); // languageId -> counter, bumped when settings/patterns/target change
  const gen = (id) => generation.get(id) ?? 0;
  const invalidate = (id) => generation.set(id, gen(id) + 1);

  function lang(id) {
    const l = db.getLanguage(Number(id));
    if (!l) throw new HttpError(404, 'Language not found');
    return l;
  }
  const keysOf = (l) => db.getPatterns(l.id).map((p) => p.key);

  function checkConfirm(l, confirm) {
    if (!sameName(confirm, l.name)) throw new HttpError(400, `Type "${l.name}" to confirm.`);
  }

  function validLanguage(body, existingId = null) {
    const name = field(body.name, 'Name', { max: 40 });
    if (db.listLanguages().some((l) => l.id !== existingId && sameName(l.name, name))) {
      throw new HttpError(400, `There is already a language called "${name}".`);
    }
    return {
      name,
      level: field(body.level, 'Level', { max: 20 }),
      native: field(body.native, 'Native language', { max: 40 }),
      explain: field(body.explain, 'Explanation language', { required: false, max: 40 }) || 'English',
      goal: field(body.goal, 'Goal', { required: false, max: 300 }),
      unit: body.unit === 'characters' || body.unit === 'words' ? body.unit : defaultUnit(name),
    };
  }

  function checkPatternList(list) {
    if (!Array.isArray(list)) throw new HttpError(400, 'patterns must be a list');
    if (list.length > 20) throw new HttpError(400, 'At most 20 patterns.');
    for (const p of list) {
      if (!p || typeof p !== 'object' || !String(p.label || p.key || '').trim()) throw new HttpError(400, 'Every pattern needs a label.');
    }
    return list;
  }

  async function generateTopic(l, pattern) {
    const prompt = buildTopicPrompt(l, pattern, db.recentTopicTexts(l.id, 10));
    return parseTopic(await runCodex(prompt, { schema: topicSchema }));
  }

  function prefetch(l) {
    if (inflight.has(l.id)) return;
    const pattern = db.practicePattern(l.id);
    if (!pattern || db.hasReadyTopic(l.id, pattern.id)) return;
    const started = gen(l.id);
    const job = generateTopic(l, pattern)
      .then((topic) => {
        if (gen(l.id) === started && db.getLanguage(l.id)) db.addTopic(l.id, pattern.id, topic, 'ready');
      })
      .catch((e) => log(`topic prefetch failed: ${e.message}`))
      .finally(() => inflight.delete(l.id));
    inflight.set(l.id, job);
  }

  async function servePractice(l) {
    let topic = db.currentTopic(l.id);
    if (!topic && inflight.has(l.id)) await inflight.get(l.id);
    const pattern = db.practicePattern(l.id);
    if (!topic && pattern) {
      topic = db.promoteReadyTopic(l.id, pattern.id);
      if (!topic) {
        try {
          const t = await generateTopic(l, pattern);
          topic = db.getTopic(l.id, db.addTopic(l.id, pattern.id, t, 'current'));
        } catch (e) {
          log(`topic fallback: ${e.message}`);
          return { mode: 'fallback', prompt: buildTopicPrompt(l, pattern, db.recentTopicTexts(l.id, 10)), reason: e.message, patternId: pattern.id };
        }
      }
    }
    if (!topic) throw new HttpError(400, 'Add at least one pattern in Settings first.');
    prefetch(l);
    return { mode: 'codex', topic };
  }

  function practiceTopic(l, topicId) {
    const topic = db.getTopic(l.id, Number(topicId));
    if (!topic) throw new HttpError(404, 'Practice topic not found');
    return topic;
  }

  function finishPractice(l, topic) {
    db.setTopicStatus(l.id, topic.id, 'used');
    db.setItem(l.id, localDate(), 'practice', true);
  }

  const practicePromptFor = (l, topic, text) =>
    buildCorrectionPrompt(l, db.getPatterns(l.id), text, { target: db.currentTarget(l.id), practice: { topic: topic.topic, structure: topic.structure } });

  function parseAnswer(fn) {
    try {
      return fn();
    } catch (e) {
      throw new HttpError(400, `Could not read the answer: ${e.message}`);
    }
  }

  // ---------- routes: [method, regex, handler(req, res, url, ...params)] ----------
  const L = '/api/languages/(\\d+)';
  const routes = [
    ['GET', '/api/status', async () => ({ codex: await codexStatus() })],

    ['GET', '/api/languages', async () => db.listLanguages()],

    ['POST', '/api/languages/propose', async (req) => {
      const body = await readJson(req);
      const info = { ...validLanguage({ ...body, name: body.name, level: body.level || '?', native: body.native || '?' }) };
      try {
        const patterns = parsePatterns(await runCodex(buildPatternPrompt(info), { schema: patternSchema }));
        return { patterns, unit: info.unit, source: 'codex' };
      } catch (e) {
        log(`pattern fallback: ${e.message}`);
        const list = /german|deutsch|alem[aá]n/i.test(info.name) ? GERMAN_PATTERNS : DEFAULT_PATTERNS;
        return { patterns: list.map((p) => ({ ...p })), unit: info.unit, source: 'default', reason: e.message };
      }
    }],

    ['POST', '/api/languages', async (req) => {
      const body = await readJson(req);
      const info = validLanguage(body);
      const patterns = checkPatternList(body.patterns ?? []);
      return db.getLanguage(db.createLanguage({ ...info, patterns }));
    }],

    ['PUT', L, async (req, res, url, id) => {
      const l = lang(id);
      const body = await readJson(req);
      const info = validLanguage({ ...l, ...body }, l.id);
      invalidate(l.id);
      return db.updateLanguage(l.id, info);
    }],

    ['GET', `${L}/patterns`, async (req, res, url, id) => db.getPatterns(lang(id).id)],

    ['PUT', `${L}/patterns`, async (req, res, url, id) => {
      const l = lang(id);
      const list = checkPatternList((await readJson(req)).patterns);
      invalidate(l.id);
      return db.savePatterns(l.id, list);
    }],

    ['POST', `${L}/reset`, async (req, res, url, id) => {
      const l = lang(id);
      checkConfirm(l, (await readJson(req)).confirm);
      invalidate(l.id);
      db.resetLanguage(l.id, localDate());
      return { ok: true, language: db.getLanguage(l.id) };
    }],

    ['POST', `${L}/delete`, async (req, res, url, id) => {
      const l = lang(id);
      checkConfirm(l, (await readJson(req)).confirm);
      db.deleteLanguage(l.id);
      return { ok: true };
    }],

    ['POST', `${L}/correct`, async (req, res, url, id) => {
      const l = lang(id);
      const text = checkText((await readJson(req)).text);
      const keys = keysOf(l);
      const prompt = buildCorrectionPrompt(l, db.getPatterns(l.id), text, { target: db.currentTarget(l.id) });
      try {
        const result = parseCorrection(await runCodex(prompt, { schema: correctionSchema(keys) }), keys);
        return { mode: 'codex', id: db.saveCorrection(l.id, text, result, 'codex'), result };
      } catch (e) {
        log(`codex fallback: ${e.message}`);
        return { mode: 'fallback', prompt, reason: e.message };
      }
    }],

    ['POST', `${L}/correct/manual`, async (req, res, url, id) => {
      const l = lang(id);
      const body = await readJson(req);
      const text = checkText(body.text);
      const result = parseAnswer(() => parseCorrection(body.answer, keysOf(l)));
      return { id: db.saveCorrection(l.id, text, result, 'manual'), result };
    }],

    ['GET', `${L}/practice`, async (req, res, url, id) => servePractice(lang(id))],

    ['POST', `${L}/practice/new`, async (req, res, url, id) => {
      const l = lang(id);
      const cur = db.currentTopic(l.id);
      if (cur) db.setTopicStatus(l.id, cur.id, 'skipped');
      return servePractice(l);
    }],

    ['POST', `${L}/practice/manual-topic`, async (req, res, url, id) => {
      const l = lang(id);
      const body = await readJson(req);
      const topic = parseAnswer(() => parseTopic(body.answer));
      const pid = db.getPatterns(l.id).find((p) => p.id === Number(body.patternId))?.id ?? db.practicePattern(l.id)?.id ?? null;
      const cur = db.currentTopic(l.id);
      if (cur) db.setTopicStatus(l.id, cur.id, 'skipped');
      return { mode: 'manual', topic: db.getTopic(l.id, db.addTopic(l.id, pid, topic, 'current')) };
    }],

    ['POST', `${L}/practice/check`, async (req, res, url, id) => {
      const l = lang(id);
      const body = await readJson(req);
      const topic = practiceTopic(l, body.topicId);
      const text = checkText(body.text);
      const keys = keysOf(l);
      const prompt = practicePromptFor(l, topic, text);
      try {
        const result = parseCorrection(await runCodex(prompt, { schema: correctionSchema(keys, { practice: true }) }), keys);
        const cid = db.saveCorrection(l.id, text, result, 'practice', { topicId: topic.id });
        finishPractice(l, topic);
        return { mode: 'codex', id: cid, result };
      } catch (e) {
        log(`practice check fallback: ${e.message}`);
        return { mode: 'fallback', prompt, reason: e.message };
      }
    }],

    ['POST', `${L}/practice/check-manual`, async (req, res, url, id) => {
      const l = lang(id);
      const body = await readJson(req);
      const topic = practiceTopic(l, body.topicId);
      const text = checkText(body.text);
      const result = parseAnswer(() => parseCorrection(body.answer, keysOf(l)));
      const cid = db.saveCorrection(l.id, text, result, 'practice', { topicId: topic.id });
      finishPractice(l, topic);
      return { id: cid, result };
    }],

    ['GET', `${L}/cards/next`, async (req, res, url, id) => db.nextCard(lang(id).id)],

    ['POST', `${L}/cards/(\\d+)/review`, async (req, res, url, id, cid) => {
      const l = lang(id);
      const { rating } = await readJson(req);
      if (!RATINGS.includes(rating)) throw new HttpError(400, `rating must be one of ${RATINGS.join(', ')}`);
      if (!db.reviewCard(l.id, Number(cid), rating)) throw new HttpError(404, 'Card not found');
      return db.nextCard(l.id);
    }],

    ['POST', `${L}/cards/(\\d+)/delete`, async (req, res, url, id, cid) => {
      const l = lang(id);
      if (!db.deleteCard(l.id, Number(cid))) throw new HttpError(404, 'Card not found');
      return db.nextCard(l.id);
    }],

    ['GET', `${L}/stats`, async (req, res, url, id) => {
      const l = lang(id);
      const measurements = MEASUREMENT_WEEKS.map((w) => ({ week: w, date: addDays(l.startDate, w * 7) }));
      return { ...db.stats(l.id), target: db.currentTarget(l.id), manualTarget: l.target, startDate: l.startDate, measurements, patterns: db.getPatterns(l.id) };
    }],

    ['GET', `${L}/errors`, async (req, res, url, id) => db.recentErrors(lang(id).id, 50)],

    ['POST', `${L}/corrections/(\\d+)/delete`, async (req, res, url, id, cid) => {
      const l = lang(id);
      db.deleteCorrection(l.id, Number(cid));
      return { ok: true };
    }],

    ['POST', `${L}/target`, async (req, res, url, id) => {
      const l = lang(id);
      const { key } = await readJson(req);
      if (key && !keysOf(l).includes(key)) throw new HttpError(400, 'Unknown pattern');
      invalidate(l.id);
      db.setTarget(l.id, key || null);
      return { target: db.currentTarget(l.id), manualTarget: db.getLanguage(l.id).target };
    }],

    ['GET', `${L}/today`, async (req, res, url, id) => {
      const l = lang(id);
      const date = url.searchParams.get('date');
      if (!isDate(date)) throw new HttpError(400, 'date must be YYYY-MM-DD');
      return { date, items: db.getDay(l.id, date), itemNames: CHECKLIST_ITEMS, cards: db.cardCounts(l.id) };
    }],

    ['POST', `${L}/today`, async (req, res, url, id) => {
      const l = lang(id);
      const { date, item, done } = await readJson(req);
      if (!isDate(date)) throw new HttpError(400, 'date must be YYYY-MM-DD');
      if (!CHECKLIST_ITEMS.includes(item)) throw new HttpError(400, 'Unknown item');
      db.setItem(l.id, date, item, !!done);
      return { date, items: db.getDay(l.id, date) };
    }],
  ].map(([method, pattern, handler]) => ({ method, re: new RegExp(`^${pattern}$`), handler }));

  function match(method, pathname) {
    for (const r of routes) {
      if (r.method !== method) continue;
      const m = r.re.exec(pathname);
      if (m) return { handler: r.handler, params: m.slice(1) };
    }
    return null;
  }

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://local');
    try {
      const hit = match(req.method, url.pathname);
      if (hit && req.method !== 'GET' && !/^application\/json\b/i.test(req.headers['content-type'] || '')) {
        throw new HttpError(415, 'Send JSON (content-type: application/json).');
      }
      if (hit) {
        const out = await hit.handler(req, res, url, ...hit.params);
        if (!res.headersSent) send(res, 200, out);
      } else if (url.pathname.startsWith('/api/')) {
        throw new HttpError(404, 'Not found');
      } else if (req.method === 'GET' || req.method === 'HEAD') {
        await serveStatic(url.pathname, res);
      } else {
        throw new HttpError(405, 'Method not allowed');
      }
    } catch (e) {
      const status = e.status || 500;
      if (status === 500) log(`error: ${e.stack || e.message}`);
      if (!res.headersSent) send(res, status, { error: status === 500 ? 'Internal error' : e.message });
    }
  });
  server.idle = () => Promise.all([...inflight.values()]);
  return server;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT || 8080);
  const dataDir = process.env.DATA_DIR || '/data';
  await fs.mkdir(dataDir, { recursive: true });
  const db = openDb(path.join(dataDir, 'coach.db'));
  if (db.migratedFromV1) console.log('Migrated v1 data into the language "German" (backup: coach.db.bak-v1)');
  const publicDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
  const server = createServer({ db, publicDir, log: (m) => console.log(new Date().toISOString(), m) });
  server.listen(port, () => console.log(`Language coach listening on :${port} (data: ${dataDir})`));
  const stop = () => server.close(() => { db.close(); process.exit(0); });
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
}
