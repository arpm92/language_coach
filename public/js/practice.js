// Practice tab: a short topic + a grammar structure to use, then a correction with a structure verdict.
import { $, state, api, L, showMsg, renderResult, renderFallback, patternLabel, busy } from './ui.js';

let topic = null;
const textEl = () => $('#practice-text');
const draftKey = () => `coach-practice-${state.lang.id}`;

function spin(on, label = 'Finding a topic…') {
  $('#practice-spinner').hidden = !on;
  $('#practice-spinner .js-spin-text').textContent = label;
}

function clearBelow() {
  $('#check-fallback').replaceChildren();
  $('#practice-result').replaceChildren();
  $('#practice-next').hidden = true;
}

function showTopic(t) {
  topic = t;
  const card = $('#topic-card');
  card.querySelector('.js-topic').textContent = t.topic;
  card.querySelector('.js-length').textContent = t.length || 'a few sentences';
  card.querySelector('.js-structure').textContent = t.structure;
  card.querySelector('.js-explanation').textContent = t.explanation || '';
  card.querySelector('.js-example').textContent = t.example || '';
  const p = state.patterns.find((x) => x.id === t.patternId);
  card.querySelector('.js-pattern').textContent = p ? p.label : '–';
  card.hidden = false;
  $('#practice-write').hidden = false;
  $('#topic-fallback').replaceChildren();
}

async function load(url, method) {
  showMsg('');
  clearBelow();
  $('#topic-card').hidden = true;
  $('#practice-write').hidden = true;
  spin(true);
  try {
    const out = await api(url, method ? { method, body: {} } : {});
    if (out.mode === 'fallback') {
      renderFallback($('#topic-fallback'), {
        title: 'Codex could not create a topic',
        reason: out.reason,
        prompt: out.prompt,
        saveLabel: 'Use this topic',
        onSave: async (answer) => showTopic((await api(L('/practice/manual-topic'), { body: { patternId: out.patternId, answer } })).topic),
      });
    } else {
      showTopic(out.topic);
    }
  } catch (e) {
    showMsg(e.message);
  } finally {
    spin(false);
  }
}

export function init() {
  textEl().addEventListener('input', () => {
    localStorage.setItem(draftKey(), textEl().value);
    $('#practice-count').textContent = `${textEl().value.length} / 5000`;
  });
  $('#btn-new-topic').addEventListener('click', (ev) => busy(ev.currentTarget, () => load(L('/practice/new'), 'POST')));
  $('#btn-next-topic').addEventListener('click', (ev) => busy(ev.currentTarget, () => load(L('/practice'))));
  $('#btn-check').addEventListener('click', (ev) => busy(ev.currentTarget, check));
}

export function onLanguage() {
  topic = null;
  textEl().value = localStorage.getItem(draftKey()) || '';
  $('#practice-count').textContent = `${textEl().value.length} / 5000`;
  $('#topic-card').hidden = true;
  $('#practice-write').hidden = true;
  $('#topic-fallback').replaceChildren();
  clearBelow();
}

export function show() {
  if (!topic && !$('#topic-fallback').childElementCount) load(L('/practice'));
}

async function check() {
  const text = textEl().value.trim();
  if (!text) return showMsg('Write your answer first.');
  showMsg('');
  clearBelow();
  spin(true, 'Codex is checking… (up to 60 s)');
  try {
    const out = await api(L('/practice/check'), { body: { topicId: topic.id, text } });
    if (out.mode === 'codex') return done(out.result);
    renderFallback($('#check-fallback'), {
      reason: out.reason,
      prompt: out.prompt,
      onSave: async (answer) => done((await api(L('/practice/check-manual'), { body: { topicId: topic.id, text, answer } })).result),
    });
  } catch (e) {
    showMsg(e.message);
  } finally {
    spin(false);
  }
}

function done(result) {
  renderResult($('#practice-result'), result);
  localStorage.removeItem(draftKey());
  textEl().value = '';
  $('#practice-write').hidden = true;
  $('#practice-next').hidden = false;
  topic = null;
}


