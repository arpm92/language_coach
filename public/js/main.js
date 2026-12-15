// Language Coach front end (no build step).
import { $, $$, state, api, showMsg, el, busy, patternEditor } from './ui.js';
import * as correct from './correct.js';
import * as practice from './practice.js';
import * as cards from './cards.js';
import * as insights from './insights.js';
import * as settings from './settings.js';

const TABS = {
  correct,
  practice,
  cards,
  errors: { init() {}, show: insights.showErrors, onLanguage() {} },
  today: { init() {}, show: insights.showToday, onLanguage() {} },
  settings,
};
const LAST_LANG = 'coach-last-language';
const LAST_TAB = 'coach-last-tab';

// ---------- Codex badge ----------
async function loadStatus() {
  const badge = $('#codex-badge');
  try {
    const { codex } = await api('api/status');
    badge.textContent = codex.ready ? 'Codex ready' : /not installed/i.test(codex.detail) ? 'Codex missing' : 'Codex: not signed in';
    badge.className = `badge ${codex.ready ? 'ok' : 'warn'}`;
    badge.title = codex.detail;
  } catch {
    badge.textContent = 'Server unreachable';
    badge.className = 'badge warn';
  }
}

// ---------- Languages ----------
function renderLangTabs() {
  const box = $('#lang-tabs');
  box.replaceChildren(...state.languages.map((l) => {
    const b = el('button', { role: 'tab', 'aria-selected': String(state.lang?.id === l.id) }, l.name);
    b.addEventListener('click', () => selectLanguage(l.id));
    return b;
  }));
}

export async function refreshLanguages(selectId) {
  state.languages = await api('api/languages');
  if (!state.languages.length) {
    state.lang = null;
    renderLangTabs();
    return openNew();
  }
  const want = selectId ?? state.lang?.id ?? Number(localStorage.getItem(LAST_LANG));
  await selectLanguage(state.languages.some((l) => l.id === want) ? want : state.languages[0].id);
}

async function selectLanguage(id) {
  const changed = state.lang?.id !== id;
  state.lang = state.languages.find((l) => l.id === id);
  localStorage.setItem(LAST_LANG, String(id));
  state.patterns = await api(`api/languages/${id}/patterns`);
  document.title = `${state.lang.name} · Language Coach`;
  renderLangTabs();
  showMsg('');
  if (changed) for (const t of Object.values(TABS)) t.onLanguage?.();
  $('#view-new').hidden = true;
  $('#subnav').hidden = false;
  showTab(state.tab);
}

function showTab(name) {
  if (!TABS[name]) name = 'correct';
  state.tab = name;
  showMsg("");
  localStorage.setItem(LAST_TAB, name);
  for (const b of $$('#subnav button')) b.setAttribute('aria-selected', String(b.dataset.tab === name));
  for (const s of $$('main > .tab')) s.hidden = s.id !== `tab-${name}`;
  TABS[name].show();
}

// ---------- New language ----------
let editor = null;
function openNew() {
  for (const s of $$('main > .tab')) s.hidden = true;
  $('#subnav').hidden = true;
  $('#view-new').hidden = false;
  $('#new-step2').hidden = true;
  $('#btn-cancel-new').hidden = !state.languages.length;
  for (const b of $$('#lang-tabs button')) b.setAttribute('aria-selected', 'false');
  $('#new-name').value = '';
  $('#new-goal').value = '';
  $('#new-name').focus();
}

const newInfo = () => ({
  name: $('#new-name').value.trim(),
  level: $('#new-level').value.trim(),
  native: $('#new-native').value.trim(),
  explain: $('#new-explain').value.trim() || 'English',
  goal: $('#new-goal').value.trim(),
});

$('#btn-add-lang').addEventListener('click', openNew);
$('#btn-cancel-new').addEventListener('click', () => selectLanguage(state.lang?.id ?? state.languages[0].id));
$('#btn-propose').addEventListener('click', (ev) => busy(ev.currentTarget, async () => {
  const info = newInfo();
  if (!info.name || !info.level || !info.native) return showMsg('Fill in language, level and native language.');
  showMsg('');
  $('#new-spinner').hidden = false;
  try {
    const out = await api('api/languages/propose', { body: info });
    $('#new-source').textContent = out.source === 'codex'
      ? 'Proposed by Codex for your level and native language. Edit, add or remove before you create the language. “grammar” marks structures that Practice can train.'
      : `Codex is not available (${out.reason}), so this is a generic list. Edit it as you like.`;
    $('#new-unit').value = out.unit;
    editor = patternEditor($('#new-patterns'), out.patterns);
    $('#new-step2').hidden = false;
    $('#new-step2').scrollIntoView({ behavior: 'smooth' });
  } catch (e) {
    showMsg(e.message);
  } finally {
    $('#new-spinner').hidden = true;
  }
}));
$('#btn-create').addEventListener('click', (ev) => busy(ev.currentTarget, async () => {
  try {
    const lang = await api('api/languages', { body: { ...newInfo(), unit: $('#new-unit').value, patterns: editor.get() } });
    state.tab = 'correct';
    await refreshLanguages(lang.id);
  } catch (e) {
    showMsg(e.message);
  }
}));

// ---------- Start ----------
for (const b of $$('#subnav button')) b.addEventListener('click', () => showTab(b.dataset.tab));
for (const t of Object.values(TABS)) t.init();
state.tab = localStorage.getItem(LAST_TAB) || 'correct';
loadStatus();
refreshLanguages().catch((e) => showMsg(e.message));
