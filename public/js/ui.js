// Shared helpers: state, API, small DOM builders, result / fallback / pattern editor widgets.
export const $ = (s, root = document) => root.querySelector(s);
export const $$ = (s, root = document) => [...root.querySelectorAll(s)];

export const state = { languages: [], lang: null, patterns: [], tab: 'correct' };
export const L = (p = '') => `api/languages/${state.lang.id}${p}`;

export function today() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export async function api(path, { method, body } = {}) {
  const res = await fetch(path, {
    method: method || (body ? 'POST' : 'GET'),
    headers: body ? { 'content-type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

export function showMsg(text, kind = 'error') {
  const m = $('#msg');
  m.textContent = text || '';
  m.className = `msg ${kind}`;
  m.hidden = !text;
  if (text) m.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}

// el('p.muted', 'text') / el('div', {}, [children])
export function el(spec, attrs = {}, children = []) {
  if (typeof attrs === 'string' || Array.isArray(attrs)) [attrs, children] = [{}, attrs];
  const [tag, ...classes] = spec.split('.');
  const n = document.createElement(tag || 'div');
  if (classes.length) n.className = classes.join(' ');
  for (const [k, v] of Object.entries(attrs)) {
    if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else if (v === true) n.setAttribute(k, '');
    else if (v !== false && v != null) n.setAttribute(k, v);
  }
  for (const c of [].concat(children)) if (c != null) n.append(c instanceof Node ? c : String(c));
  return n;
}

export const patternLabel = (key) => state.patterns.find((p) => p.key === key)?.label || key;

export async function busy(button, fn) {
  button.disabled = true;
  try {
    return await fn();
  } finally {
    button.disabled = false;
  }
}

/** Renders a correction result (corrected text, errors, chunks, optional practice verdict). */
export function renderResult(box, result) {
  box.replaceChildren();
  if (typeof result.structureUsed === 'boolean') {
    box.append(el('div.card', [
      el(`p.verdict.${result.structureUsed ? 'yes' : 'no'}`, result.structureUsed ? '✓ You used the structure.' : '✗ The structure is missing or wrong.'),
      result.structureFeedback ? el('p', result.structureFeedback) : null,
    ]));
  }
  const copy = el('button.secondary.small', { type: 'button' }, 'Copy');
  copy.addEventListener('click', async () => {
    await navigator.clipboard?.writeText(result.corrected).catch(() => {});
    copy.textContent = 'Copied';
    setTimeout(() => (copy.textContent = 'Copy'), 1500);
  });
  box.append(el('div.card', [el('h2', 'Corrected text'), el('p.corrected', result.corrected), copy]));
  box.append(el('h2.section-title', ['Errors ', el('span.muted', `(${result.errors.length})`)]));
  if (!result.errors.length) box.append(el('div.card.ok-card', 'No errors found. Well done!'));
  for (const e of result.errors) box.append(errorCard(e));
  if (result.chunks.length) {
    box.append(el('h2.section-title', 'Useful phrases'));
    for (const c of result.chunks) {
      box.append(el('div.card.chunk-card', [
        el('p', [el('strong', c.phrase), ' ', el('span.muted', c.meaning)]),
        el('p.example', c.example),
      ]));
    }
  }
  box.hidden = false;
}

export function errorCard(e, extra = null) {
  return el('div.card.error-card', [
    el('div.err-head', [el('span.pattern', e.label || patternLabel(e.pattern)), extra]),
    el('p', [el('s.wrong', e.wrong), ' → ', el('strong.right', e.right)]),
    el('p.muted.explanation', e.explanation),
  ]);
}

/**
 * Copy-paste fallback: shows the prompt, lets the user paste ChatGPT's answer, calls onSave(answer).
 */
export function renderFallback(box, { title, reason, prompt, onSave, saveLabel = 'Save answer' }) {
  const answer = el('textarea', { rows: 6, placeholder: "Paste ChatGPT's answer here (JSON)" });
  const copy = el('button.secondary', { type: 'button' }, 'Copy prompt');
  const save = el('button.primary', { type: 'button' }, saveLabel);
  copy.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(prompt);
      copy.textContent = 'Copied';
    } catch {
      copy.textContent = 'Select the prompt and copy it';
    }
    setTimeout(() => (copy.textContent = 'Copy prompt'), 2000);
  });
  save.addEventListener('click', () => busy(save, async () => {
    if (!answer.value.trim()) return showMsg("Paste ChatGPT's answer first.");
    try {
      await onSave(answer.value);
      box.replaceChildren();
      showMsg('');
    } catch (e) {
      showMsg(e.message);
    }
  }));
  box.replaceChildren(el('div.card', [
    el('h2', title || 'Codex is not available right now'),
    el('p.muted.small', reason || ''),
    el('ol', [el('li', 'Copy the prompt and paste it into ChatGPT.'), el('li', "Paste ChatGPT's answer here and save.")]),
    el('details', [el('summary', 'Show prompt'), el('pre', prompt)]),
    copy, answer, save,
  ]));
}

/** Editable list of patterns. Returns { get() } giving [{id?, key?, label, description, grammar}]. */
export function patternEditor(box, patterns) {
  box.replaceChildren();
  const list = el('div');
  const addRow = (p = { label: '', description: '', grammar: true }) => {
    const locked = p.key === 'other';
    const label = el('input', { value: p.label, placeholder: 'Label', maxlength: 60, 'aria-label': 'Pattern label' });
    const desc = el('input.desc', { value: p.description || '', placeholder: 'Description (optional)', maxlength: 200, 'aria-label': 'Description' });
    const grammar = el('input', { type: 'checkbox', 'aria-label': 'Grammar pattern' });
    grammar.checked = !!p.grammar;
    const del = el('button.del', { type: 'button', title: 'Remove', 'aria-label': 'Remove pattern' }, '×');
    const row = el(`div.pat-row${locked ? '.locked' : ''}`, [label, desc, el('label.grammar', [grammar, 'grammar']), locked ? el('span') : del]);
    if (locked) [label, grammar].forEach((x) => (x.disabled = true));
    del.addEventListener('click', () => row.remove());
    row._get = () => ({ ...(p.id ? { id: p.id } : {}), ...(p.key ? { key: p.key } : {}), label: label.value.trim(), description: desc.value.trim(), grammar: grammar.checked });
    list.append(row);
  };
  patterns.forEach((p) => addRow(p));
  const add = el('button.secondary.small', { type: 'button' }, '+ Add pattern');
  add.addEventListener('click', () => {
    const other = $$('.pat-row.locked', list)[0];
    addRow();
    if (other) list.append(other);
  });
  box.append(list, add);
  return {
    get: () => $$('.pat-row', list).map((r) => r._get()).filter((p) => p.label || p.key === 'other'),
  };
}
