// Settings tab: language fields, pattern editor, reset and delete.
import { $, state, api, L, showMsg, busy, patternEditor } from './ui.js';
import { refreshLanguages } from './main.js';

const FIELDS = ['name', 'level', 'native', 'explain', 'goal', 'unit'];
let editor = null;

export function init() {
  $('#btn-save-lang').addEventListener('click', (ev) => busy(ev.currentTarget, async () => {
    try {
      const body = Object.fromEntries(FIELDS.map((f) => [f, $(`#set-${f}`).value.trim()]));
      await api(L(), { method: 'PUT', body });
      await refreshLanguages(state.lang.id);
      showMsg('Saved.', 'ok');
    } catch (e) {
      showMsg(e.message);
    }
  }));

  $('#btn-save-patterns').addEventListener('click', (ev) => busy(ev.currentTarget, async () => {
    try {
      state.patterns = await api(L('/patterns'), { method: 'PUT', body: { patterns: editor.get() } });
      show();
      showMsg('Patterns saved.', 'ok');
    } catch (e) {
      showMsg(e.message);
    }
  }));

  $('#btn-reset').addEventListener('click', (ev) => busy(ev.currentTarget, async () => {
    const confirmText = $('#reset-confirm').value;
    if (confirmText.trim().toLowerCase() !== state.lang.name.toLowerCase()) return showMsg(`Type "${state.lang.name}" to confirm.`);
    try {
      await api(L('/reset'), { body: { confirm: confirmText } });
      localStorage.removeItem(`coach-draft-${state.lang.id}`);
      localStorage.removeItem(`coach-practice-${state.lang.id}`);
      $('#reset-confirm').value = '';
      await refreshLanguages(state.lang.id);
      showMsg(`${state.lang.name} was reset.`, 'ok');
    } catch (e) {
      showMsg(e.message);
    }
  }));

  $('#btn-delete-lang').addEventListener('click', (ev) => busy(ev.currentTarget, async () => {
    const confirmText = $('#delete-confirm').value;
    if (confirmText.trim().toLowerCase() !== state.lang.name.toLowerCase()) return showMsg(`Type "${state.lang.name}" to confirm.`);
    try {
      const name = state.lang.name;
      await api(L('/delete'), { body: { confirm: confirmText } });
      $('#delete-confirm').value = '';
      state.lang = null;
      await refreshLanguages();
      showMsg(`${name} was deleted.`, 'ok');
    } catch (e) {
      showMsg(e.message);
    }
  }));
}

export function onLanguage() {
  $('#reset-confirm').value = '';
  $('#delete-confirm').value = '';
}

export function show() {
  for (const f of FIELDS) $(`#set-${f}`).value = state.lang[f] ?? '';
  $('#set-start').textContent = `Started ${state.lang.startDate}`;
  editor = patternEditor($('#set-patterns'), state.patterns);
}
