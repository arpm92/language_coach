// HTTP server: static page + JSON API. No dependencies.
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildPrompt, parseResult, PATTERNS } from './prompt.js';
import { openDb, CHECKLIST_ITEMS } from './db.js';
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
  if (!t) throw new HttpError(400, 'Please enter some German text.');
  if (t.length > MAX_TEXT) throw new HttpError(400, `Text is too long (max ${MAX_TEXT} characters).`);
  return t;
}

const isDate = (d) => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d);
const addDays = (iso, n) => new Date(Date.parse(iso + 'T12:00:00Z') + n * 86400000).toISOString().slice(0, 10);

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

  const routes = {
    'GET /api/status': async () => ({ codex: await codexStatus() }),

    'POST /api/correct': async (req) => {
      const text = checkText((await readJson(req)).text);
      const prompt = buildPrompt(text, db.currentTarget());
      try {
        const result = parseResult(await runCodex(prompt));
        return { mode: 'codex', id: db.saveCorrection(text, result, 'codex'), result };
      } catch (e) {
        log(`codex fallback: ${e.message}`);
        return { mode: 'fallback', prompt, reason: e.message };
      }
    },

    'POST /api/correct/manual': async (req) => {
      const body = await readJson(req);
      const text = checkText(body.text);
      let result;
      try {
        result = parseResult(body.answer);
      } catch (e) {
        throw new HttpError(400, `Could not read the answer: ${e.message}`);
      }
      return { id: db.saveCorrection(text, result, 'manual'), result };
    },

    'GET /api/stats': async () => {
      const { startDate } = db.getSettings();
      const measurements = MEASUREMENT_WEEKS.map((w) => ({ week: w, date: addDays(startDate, w * 7) }));
      return { ...db.stats(), target: db.currentTarget(), startDate, measurements, patterns: PATTERNS };
    },

    'GET /api/errors': async () => db.recentErrors(50),

    'GET /api/anki.tsv': async (req, res) => {
      const date = new Date().toISOString().slice(0, 10);
      send(res, 200, db.ankiTsv(), {
        'content-type': 'text/tab-separated-values; charset=utf-8',
        'content-disposition': `attachment; filename="deutsch-karten-${date}.tsv"`,
      });
    },

    'GET /api/today': async (req, res, url) => {
      const date = url.searchParams.get('date');
      if (!isDate(date)) throw new HttpError(400, 'date must be YYYY-MM-DD');
      return { date, items: db.getDay(date), itemNames: CHECKLIST_ITEMS };
    },

    'POST /api/today': async (req) => {
      const { date, item, done } = await readJson(req);
      if (!isDate(date)) throw new HttpError(400, 'date must be YYYY-MM-DD');
      if (!CHECKLIST_ITEMS.includes(item)) throw new HttpError(400, 'Unknown item');
      db.setItem(date, item, !!done);
      return { date, items: db.getDay(date) };
    },

    'GET /api/settings': async () => db.getSettings(),

    'POST /api/settings': async (req) => {
      const { target } = await readJson(req);
      if (target !== null && target !== '' && !PATTERNS.includes(target)) throw new HttpError(400, 'Unknown pattern');
      db.setTarget(target || null);
      return db.getSettings();
    },
  };

  return http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://local');
    try {
      const handler = routes[`${req.method} ${url.pathname}`];
      if (handler) {
        const out = await handler(req, res, url);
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
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT || 8080);
  const dataDir = process.env.DATA_DIR || '/data';
  await fs.mkdir(dataDir, { recursive: true });
  const db = openDb(path.join(dataDir, 'coach.db'));
  const publicDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
  const server = createServer({ db, publicDir, log: (m) => console.log(new Date().toISOString(), m) });
  server.listen(port, () => console.log(`Language coach listening on :${port} (data: ${dataDir})`));
  const stop = () => server.close(() => { db.close(); process.exit(0); });
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
}
