// Cards tab: spaced-repetition review of errors and phrases.
import { $, $$, state, api, L, showMsg } from './ui.js';

let current = null;
let revealed = false;

function render(out) {
  current = out.card;
  revealed = false;
  $('#cards-count').textContent = `${out.due} due · ${out.newLeft} new left today`;
  $('#card-box').hidden = !current;
  $('#cards-done').hidden = !!current;
  if (!current) return;
  $('#card-box .js-card-kind').textContent = current.kind === 'error'
    ? `Fix it · ${current.patternLabel || 'error'}`
    : `Say it in ${state.lang.name}`;
  $('#card-box .js-front').textContent = current.front;
  $('#card-box .js-back').textContent = current.back;
  $('#card-box .js-back-wrap').hidden = true;
  $('#btn-show').hidden = false;
  $('#rate-row').hidden = true;
}

function reveal() {
  if (!current) return;
  revealed = true;
  $('#card-box .js-back-wrap').hidden = false;
  $('#btn-show').hidden = true;
  $('#rate-row').hidden = false;
}

async function rate(rating) {
  if (!current || !revealed) return;
  const id = current.id;
  current = null;
  try {
    render(await api(L(`/cards/${id}/review`), { body: { rating } }));
  } catch (e) {
    showMsg(e.message);
  }
}

export function init() {
  $('#btn-show').addEventListener('click', reveal);
  for (const b of $$('#rate-row button')) b.addEventListener('click', () => rate(b.dataset.rating));
  $('#btn-delete-card').addEventListener('click', async () => {
    if (!current || !confirm('Delete this card? It will not come back.')) return;
    try {
      render(await api(L(`/cards/${current.id}/delete`), { body: {} }));
    } catch (e) {
      showMsg(e.message);
    }
  });
  document.addEventListener('keydown', (e) => {
    if (state.tab !== 'cards' || $('#tab-cards').hidden || e.target.closest('input, textarea, select')) return;
    if (e.key === ' ' || e.key === 'Enter') {
      if (!revealed) {
        e.preventDefault();
        reveal();
      }
    } else if (['1', '2', '3', '4'].includes(e.key)) {
      rate(['again', 'hard', 'good', 'easy'][Number(e.key) - 1]);
    }
  });
}

export function onLanguage() {
  current = null;
}

export async function show() {
  try {
    render(await api(L('/cards/next')));
  } catch (e) {
    showMsg(e.message);
  }
}
