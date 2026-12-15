// Correct tab: free text -> Codex correction (or copy-paste fallback).
import { $, state, api, L, showMsg, renderResult, renderFallback, patternLabel, busy } from './ui.js';

const text = () => $('#text');
const draftKey = () => `coach-draft-${state.lang.id}`;

function updateCount() {
  $('#count').textContent = `${text().value.length} / 5000`;
}

export function init() {
  text().addEventListener('input', () => {
    localStorage.setItem(draftKey(), text().value);
    updateCount();
  });
  $('#btn-correct').addEventListener('click', (ev) => busy(ev.currentTarget, run));
}

export function onLanguage() {
  text().value = localStorage.getItem(draftKey()) || '';
  text().placeholder = `Write in ${state.lang.name}: an email, a message, or 3–5 sentences about your day.`;
  $('#correct-result').replaceChildren();
  $('#correct-fallback').replaceChildren();
  updateCount();
}

export async function show() {
  try {
    const s = await api(L('/stats'));
    for (const n of document.querySelectorAll('.js-target')) n.textContent = s.target ? patternLabel(s.target) : 'none yet';
  } catch (e) {
    showMsg(e.message);
  }
}

async function run() {
  const value = text().value.trim();
  if (!value) return showMsg(`Write some ${state.lang.name} first.`);
  showMsg('');
  $('#correct-result').replaceChildren();
  $('#correct-fallback').replaceChildren();
  $('#correct-spinner').hidden = false;
  try {
    const out = await api(L('/correct'), { body: { text: value } });
    if (out.mode === 'codex') return done(out.result);
    renderFallback($('#correct-fallback'), {
      reason: out.reason,
      prompt: out.prompt,
      onSave: async (answer) => done((await api(L('/correct/manual'), { body: { text: value, answer } })).result),
    });
  } catch (e) {
    showMsg(e.message);
  } finally {
    $('#correct-spinner').hidden = true;
  }
}

function done(result) {
  renderResult($('#correct-result'), result);
  localStorage.removeItem(draftKey());
  show();
}
