// Errors and Today tabs.
import { $, state, api, L, showMsg, el, errorCard, today } from './ui.js';

const ITEM_LABELS = {
  shadowing: 'Shadowing (5 min) — repeat a native clip and record yourself',
  cards: 'Cards (10 min) — review what is due in the Cards tab',
  practice: 'Practice (5 min) — one topic in the Practice tab',
  'write-first': 'Write one real message yourself first, then correct it',
  'log-sentences': '3–5 log sentences using your grammar target',
};

const setTarget = (s) => {
  const label = s.target ? s.patterns.find((p) => p.key === s.target)?.label || s.target : 'none yet';
  for (const n of document.querySelectorAll('.js-target')) n.textContent = label;
};

export async function showErrors() {
  try {
    const [s, errors] = await Promise.all([api(L('/stats')), api(L('/errors'))]);
    setTarget(s);

    const sel = $('#target-select');
    sel.replaceChildren(
      el('option', { value: '' }, 'Automatic (most frequent)'),
      ...s.patterns.map((p) => el('option', { value: p.key }, p.label + (p.grammar ? '' : ' (not grammar)'))),
    );
    sel.value = s.manualTarget || '';
    sel.onchange = async () => {
      try {
        await api(L('/target'), { body: { key: sel.value || null } });
        showErrors();
      } catch (e) {
        showMsg(e.message);
      }
    };

    const bars = $('#pattern-bars');
    const max = Math.max(1, ...s.byPattern.map((p) => p.count));
    bars.replaceChildren(...(s.byPattern.length
      ? s.byPattern.map((p, i) => el(`div.bar-row${i < 3 && !p.archived ? '.top' : ''}`, [
        el('span.bar-label', p.label + (p.archived ? ' (removed)' : '')),
        el('span.bar', [el('span', { style: `width:${(p.count / max) * 100}%` })]),
        el('span.bar-count', String(p.count)),
      ]))
      : [el('p.muted', 'No data yet. Correct a text first.')]));

    for (const n of document.querySelectorAll('.js-unit')) n.textContent = s.unit;
    for (const n of document.querySelectorAll('.js-unit-cap')) n.textContent = s.unit === 'characters' ? 'Chars' : 'Words';
    $('#week-table tbody').replaceChildren(...s.perWeek.map((w) => el('tr', [
      el('td', w.week), el('td', String(w.units)), el('td', String(w.errors)), el('td', String(w.per100)),
    ])));

    const list = $('#recent-errors');
    list.replaceChildren(...(errors.length ? errors.map((e) => {
      const del = el('button.link.small', { type: 'button', title: 'Delete the whole correction this error came from' }, 'delete text');
      del.addEventListener('click', async () => {
        if (!confirm('Delete this correction with all its errors, phrases and cards?')) return;
        try {
          await api(L(`/corrections/${e.correctionId}/delete`), { body: {} });
          showErrors();
        } catch (err) {
          showMsg(err.message);
        }
      });
      return errorCard(e, del);
    }) : [el('p.muted', 'No errors saved yet.')]));
  } catch (e) {
    showMsg(e.message);
  }
}

export async function showToday() {
  const date = today();
  try {
    const [day, s] = await Promise.all([api(L(`/today?date=${date}`)), api(L('/stats'))]);
    setTarget(s);
    $('#today-title').textContent = `Today · ${new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })}`;
    const box = $('#checklist');
    box.replaceChildren(...day.itemNames.map((name) => {
      const input = el('input', { type: 'checkbox' });
      input.checked = !!day.items[name];
      input.addEventListener('change', async () => {
        try {
          await api(L('/today'), { body: { date, item: name, done: input.checked } });
          progress();
        } catch (e) {
          showMsg(e.message);
        }
      });
      const extra = name === 'cards' ? ` (${day.cards.due} due, ${day.cards.newLeft} new)` : '';
      return el('li', [el('label', [input, el('span', ITEM_LABELS[name] + extra)])]);
    }));
    const progress = () => {
      const all = box.querySelectorAll('input');
      const done = [...all].filter((i) => i.checked).length;
      $('#today-progress').textContent = done === all.length ? 'All done for today. 🎉' : `${done} of ${all.length} done`;
    };
    progress();

    const now = date;
    let nextMarked = false;
    $('#measurements').replaceChildren(...s.measurements.map((m) => {
      const past = m.date < now;
      const isNext = !past && !nextMarked;
      if (isNext) nextMarked = true;
      const when = new Date(m.date + 'T12:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
      return el(`li${past ? '.past' : isNext ? '.next' : ''}`, `Week ${m.week}: ${when}${m.date === now ? ' (today)' : ''}`);
    }));
  } catch (e) {
    showMsg(e.message);
  }
}


