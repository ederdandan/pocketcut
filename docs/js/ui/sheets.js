// Painel inferior genérico + controles reutilizáveis.
import { icon } from './icons.js';

const $ = (id) => document.getElementById(id);
let onCloseCb = null;

export function openSheet(title, build, { onClose } = {}) {
  closeSheet(true);
  $('sheet-title').textContent = title;
  const body = $('sheet-body');
  body.innerHTML = '';
  build(body);
  onCloseCb = onClose || null;
  $('sheet').hidden = false;
  $('sheet-backdrop').hidden = false;
}

export function closeSheet(silent = false) {
  if ($('sheet').hidden) return;
  $('sheet').hidden = true;
  $('sheet-backdrop').hidden = true;
  const cb = onCloseCb;
  onCloseCb = null;
  if (!silent) cb?.();
}

export function isSheetOpen() { return !$('sheet').hidden; }

export function initSheets() {
  $('sheet-close').innerHTML = icon('close');
  $('sheet-close').onclick = () => closeSheet();
  $('sheet-backdrop').onclick = () => closeSheet();
}

export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') el.className = v;
    else if (k === 'html') el.innerHTML = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (v === true) el.setAttribute(k, '');
    else if (v !== false && v != null) el.setAttribute(k, v);
  }
  for (const c of children.flat()) if (c != null) el.append(c.nodeType ? c : document.createTextNode(c));
  return el;
}

export function field(label, ...children) {
  return h('div', { class: 'field' }, h('div', { class: 'field-label' }, label), ...children);
}

export function segmented(options, value, onChange) {
  const wrap = h('div', { class: 'seg' });
  const render = (v) => {
    wrap.innerHTML = '';
    for (const o of options) {
      wrap.append(h('button', { class: o.value === v ? 'on' : '', onclick: () => { render(o.value); onChange(o.value); } }, o.label));
    }
  };
  render(value);
  return wrap;
}

export function slider({ min, max, step, value, format = (v) => v, onInput, onChange }) {
  const out = h('output', {}, format(value));
  const input = h('input', { type: 'range', min, max, step, value });
  input.addEventListener('input', () => { out.textContent = format(+input.value); onInput?.(+input.value); });
  input.addEventListener('change', () => onChange?.(+input.value));
  return h('div', { class: 'range-row' }, input, out);
}

export function toggle(label, hint, checked, onChange) {
  const input = h('input', { type: 'checkbox' });
  input.checked = !!checked;
  input.addEventListener('change', () => onChange(input.checked));
  return h('label', { class: 'toggle' },
    h('span', {}, label, hint ? h('small', {}, hint) : null),
    h('span', { class: 'switch' }, input, h('span')));
}

export function swatches(colors, value, onChange, { allowNone = false } = {}) {
  const wrap = h('div', { class: 'swatches' });
  const render = (v) => {
    wrap.innerHTML = '';
    if (allowNone) wrap.append(h('button', { class: 'swatch none' + (v == null ? ' on' : ''), 'aria-label': 'Sem fundo', onclick: () => { render(null); onChange(null); } }));
    for (const c of colors) {
      const b = h('button', { class: 'swatch' + (v === c ? ' on' : ''), 'aria-label': c, onclick: () => { render(c); onChange(c); } });
      b.style.background = c;
      wrap.append(b);
    }
  };
  render(value);
  return wrap;
}

let toastTimer = 0;
export function toast(msg, ms = 2400) {
  const t = $('toast');
  t.textContent = msg;
  t.hidden = false;
  t.classList.remove('clickable');
  t.onclick = null;
  clearTimeout(toastTimer);
  if (ms) toastTimer = setTimeout(() => { t.hidden = true; }, ms);
}
export function hideToast() { $('toast').hidden = true; }

/** Pergunta simples com campo de texto. */
export function promptSheet(title, value, okLabel, onOk) {
  openSheet(title, (body) => {
    const input = h('input', { class: 'text-input', value, maxlength: 60 });
    const ok = h('button', { class: 'btn btn-accent btn-block', onclick: () => { closeSheet(true); onOk(input.value.trim()); } }, okLabel);
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') ok.click(); });
    body.append(input, ok);
    setTimeout(() => { input.focus(); input.select(); }, 50);
  });
}

export function confirmSheet(title, message, okLabel, onOk) {
  openSheet(title, (body) => {
    body.append(
      h('p', { class: 'muted' }, message),
      h('button', { class: 'btn btn-block', style: 'background: var(--danger); color: #fff', onclick: () => { closeSheet(true); onOk(); } }, okLabel),
      h('button', { class: 'btn btn-block', onclick: () => closeSheet() }, 'Cancelar'),
    );
  });
}
