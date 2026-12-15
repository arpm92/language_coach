// Deutsch Coach front end (no build step).
const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];

const PATTERN_LABELS = {
  'verb-position': 'Verbstellung',
  'adjective-ending': 'Adjektivendung',
  gender: 'Genus (der/die/das)',
  'case-preposition': 'Kasus nach Präposition',
  'separable-verb': 'Trennbares Verb',
  konjunktiv: 'Konjunktiv II',
  'word-choice': 'Wortwahl',
  spelling: 'Rechtschreibung',
  other: 'Sonstiges',
};
const ITEM_LABELS = {
  shadowing: 'Shadowing (5 Min.) – nachsprechen und aufnehmen',
  anki: 'Anki (10 Min.) – Fehler und Wendungen',
  'write-first': 'Eine E-Mail/Nachricht zuerst selbst schreiben',
  'log-sentences': '3–5 Sätze im Tageslog auf Deutsch',
};
const label = (p) => PATTERN_LABELS[p] || p;
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const DRAFT_KEY = 'coach-draft';

async function api(path, opts = {}) {
  const res = await fetch(path, {
    ...opts,
    headers: opts.body ? { 'content-type': 'application/json' } : undefined,
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

function showMsg(text, kind = 'error') {
  const m = $('#msg');
  m.textContent = text;
  m.className = `msg ${kind}`;
  m.hidden = !text;
}

// ---------- Tabs ----------
function showTab(name) {
  for (const b of $$('nav button')) b.setAttribute('aria-selected', String(b.dataset.tab === name));
  for (const s of $$('.tab')) s.hidden = s.id !== `tab-${name}`;
  if (name === 'errors') loadStats();
  if (name === 'today') loadToday();
  history.replaceState(null, '', `#${name}`);
}
for (const b of $$('nav button')) b.addEventListener('click', () => showTab(b.dataset.tab));

// ---------- Status ----------
async function loadStatus() {
  const badge = $('#codex-badge');
  try {
    const { codex } = await api('api/status');
    badge.textContent = codex.ready
      ? 'Codex bereit'
      : /not installed/i.test(codex.detail) ? 'Codex fehlt' : 'Codex: nicht angemeldet';
    badge.className = `badge ${codex.ready ? 'ok' : 'warn'}`;
    badge.title = codex.detail;
  } catch {
    badge.textContent = 'Server nicht erreichbar';
    badge.className = 'badge warn';
  }
}

// ---------- Correct ----------
const textEl = $('#text');
textEl.value = localStorage.getItem(DRAFT_KEY) || '';
const updateCount = () => ($('#count').textContent = `${textEl.value.length} / 5000`);
textEl.addEventListener('input', () => {
  localStorage.setItem(DRAFT_KEY, textEl.value);
  updateCount();
});
updateCount();

function renderResult(result) {
  $('#fallback').hidden = true;
  $('#result').hidden = false;
  $('#corrected').textContent = result.corrected;
  $('#err-count').textContent = `(${result.errors.length})`;
  const list = $('#error-list');
  list.replaceChildren();
  if (!result.errors.length) list.innerHTML = '<p class="card ok-card">Keine Fehler gefunden. Sehr gut!</p>';
  for (const e of result.errors) list.append(errorCard(e));
  const chunks = $('#chunk-list');
  chunks.replaceChildren();
  if (!result.chunks.length) chunks.innerHTML = '<p class="muted">Keine Vorschläge.</p>';
  for (const c of result.chunks) {
    const n = $('#tpl-chunk').content.cloneNode(true);
    n.querySelector('.phrase').textContent = c.phrase;
    n.querySelector('.meaning').textContent = `– ${c.meaning}`;
    n.querySelector('.example').textContent = c.example;
    chunks.append(n);
  }
  localStorage.removeItem(DRAFT_KEY);
  $('#result').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function errorCard(e) {
  const n = $('#tpl-error').content.cloneNode(true);
  const p = n.querySelector('.pattern');
  p.textContent = label(e.pattern);
  p.dataset.pattern = e.pattern;
  n.querySelector('.wrong').textContent = e.wrong;
  n.querySelector('.right').textContent = e.right;
  n.querySelector('.explanation').textContent = e.explanation;
  return n;
}

$('#btn-correct').addEventListener('click', async () => {
  showMsg('');
  const text = textEl.value.trim();
  if (!text) return showMsg('Bitte zuerst einen Text eingeben.');
  const btn = $('#btn-correct');
  btn.disabled = true;
  $('#spinner').hidden = false;
  $('#result').hidden = true;
  $('#fallback').hidden = true;
  try {
    const r = await api('api/correct', { method: 'POST', body: { text } });
    if (r.mode === 'codex') {
      renderResult(r.result);
      refreshTarget();
    } else {
      $('#fallback-reason').textContent = r.reason;
      $('#fallback-prompt').textContent = r.prompt;
      $('#answer').value = '';
      $('#fallback').hidden = false;
      loadStatus();
    }
  } catch (e) {
    showMsg(e.message);
  } finally {
    btn.disabled = false;
    $('#spinner').hidden = true;
  }
});

async function copy(text, btn) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    // Clipboard API needs HTTPS or localhost; fall back to a selection copy.
    const ta = document.createElement('textarea');
    ta.value = text;
    document.body.append(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
  }
  const old = btn.textContent;
  btn.textContent = 'Kopiert ✓';
  setTimeout(() => (btn.textContent = old), 1500);
}
$('#btn-copy').addEventListener('click', (ev) => copy($('#fallback-prompt').textContent, ev.target));
$('#btn-copy-corrected').addEventListener('click', (ev) => copy($('#corrected').textContent, ev.target));

$('#btn-manual').addEventListener('click', async () => {
  showMsg('');
  try {
    const r = await api('api/correct/manual', { method: 'POST', body: { text: textEl.value, answer: $('#answer').value } });
    renderResult(r.result);
    refreshTarget();
  } catch (e) {
    showMsg(e.message);
  }
});

// ---------- Stats / errors ----------
async function refreshTarget() {
  const s = await api('api/stats');
  for (const el of $$('.js-target')) el.textContent = s.target ? label(s.target) : 'noch keins';
  return s;
}

async function loadStats() {
  const [s, settings, recent] = await Promise.all([refreshTarget(), api('api/settings'), api('api/errors')]);
  const sel = $('#target-select');
  sel.replaceChildren(new Option('Automatisch', ''), ...s.patterns.map((p) => new Option(label(p), p)));
  sel.value = settings.target || '';

  const bars = $('#pattern-bars');
  bars.replaceChildren();
  const max = Math.max(1, ...s.byPattern.map((p) => p.count));
  if (!s.byPattern.length) bars.innerHTML = '<p class="muted">Noch keine Daten.</p>';
  for (const p of s.byPattern) {
    const row = document.createElement('div');
    row.className = 'bar-row';
    row.innerHTML = '<span class="bar-label"></span><span class="bar"><span></span></span><span class="bar-count"></span>';
    row.querySelector('.bar-label').textContent = label(p.pattern);
    row.querySelector('.bar > span').style.width = `${(p.count / max) * 100}%`;
    row.querySelector('.bar-count').textContent = p.count;
    if (s.top3.includes(p.pattern)) row.classList.add('top');
    bars.append(row);
  }

  const tbody = $('#week-table tbody');
  tbody.replaceChildren();
  if (!s.perWeek.length) tbody.innerHTML = '<tr><td colspan="4" class="muted">Noch keine Daten.</td></tr>';
  for (const w of s.perWeek) {
    const tr = document.createElement('tr');
    for (const v of [w.week, w.words, w.errors, w.per100]) {
      const td = document.createElement('td');
      td.textContent = v;
      tr.append(td);
    }
    tbody.append(tr);
  }

  const list = $('#recent-errors');
  list.replaceChildren();
  if (!recent.length) list.innerHTML = '<p class="muted">Noch keine Fehler gespeichert.</p>';
  for (const e of recent) list.append(errorCard(e));
}

$('#target-select').addEventListener('change', async (ev) => {
  await api('api/settings', { method: 'POST', body: { target: ev.target.value || null } });
  loadStats();
});

// ---------- Today ----------
async function loadToday() {
  const date = today();
  const [{ items, itemNames }, s] = await Promise.all([api(`api/today?date=${date}`), refreshTarget()]);
  $('#today-title').textContent = new Date().toLocaleDateString('de-DE', { weekday: 'long', day: 'numeric', month: 'long' });
  const ul = $('#checklist');
  ul.replaceChildren();
  for (const name of itemNames) {
    const li = document.createElement('li');
    li.innerHTML = '<label><input type="checkbox"> <span></span></label>';
    const cb = li.querySelector('input');
    cb.checked = items[name];
    li.querySelector('span').textContent = ITEM_LABELS[name] || name;
    cb.addEventListener('change', async () => {
      await api('api/today', { method: 'POST', body: { date, item: name, done: cb.checked } });
      updateProgress();
    });
    ul.append(li);
  }
  const updateProgress = () => {
    const done = $$('#checklist input:checked').length;
    $('#today-progress').textContent = done === itemNames.length ? 'Alles erledigt. Bis morgen!' : `${done} von ${itemNames.length} erledigt`;
  };
  updateProgress();

  const m = $('#measurements');
  m.replaceChildren();
  const now = today();
  let nextMarked = false;
  for (const x of s.measurements) {
    const li = document.createElement('li');
    const d = new Date(x.date + 'T12:00:00').toLocaleDateString('de-DE', { day: 'numeric', month: 'long', year: 'numeric' });
    li.textContent = `Woche ${x.week}: ${d}`;
    if (x.date < now) li.className = 'past';
    else if (!nextMarked) {
      li.className = 'next';
      li.textContent += ' ← nächste';
      nextMarked = true;
    }
    m.append(li);
  }
}

// ---------- Init ----------
const initial = location.hash.slice(1);
showTab(['correct', 'errors', 'today', 'anki'].includes(initial) ? initial : 'correct');
loadStatus();
refreshTarget().catch(() => {});
