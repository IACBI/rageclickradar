// RageClickRadar dashboard — DOM helpers and small components shared by every
// view. Nothing here touches the document at import time, so modules that
// import it stay loadable in Node for the unit tests.

/**
 * Signal display metadata, in fixed display order. Each signal has its own
 * color (--sig-<key> in app.css) and its own shape, so it stays recognizable
 * without color. `points` is the shape as x,y pairs on a unit radius; a signal
 * without points is a circle.
 */
export const SIGNALS = [
  { key: 'rage', label: 'Rage', title: 'Rage clicks', points: [[0, -1.2], [1.2, 0], [0, 1.2], [-1.2, 0]] },
  { key: 'dead', label: 'Dead', title: 'Dead clicks', points: null },
  { key: 'formaband', label: 'Abandon', title: 'Form abandonment', points: [[-0.9, -0.9], [0.9, -0.9], [0.9, 0.9], [-0.9, 0.9]] },
  { key: 'correction', label: 'Correction', title: 'Input corrections', points: [[0, -1.1], [1.15, 0.9], [-1.15, 0.9]] },
];
export const SIGNAL_BY_KEY = Object.fromEntries(SIGNALS.map((s) => [s.key, s]));

const SVG_NS = 'http://www.w3.org/2000/svg';

function build(node, attrs, children) {
  for (const [key, value] of Object.entries(attrs || {})) {
    if (value === undefined || value === null || value === false) continue;
    if (key.startsWith('on') && typeof value === 'function') {
      node.addEventListener(key.slice(2), value);
    } else if (key === 'style') {
      // Through the CSSOM, because the dashboard's CSP blocks style attributes.
      for (const [prop, v] of Object.entries(value)) node.style.setProperty(prop, v);
    } else {
      node.setAttribute(key, value === true ? '' : String(value));
    }
  }
  for (const child of children) {
    if (child === undefined || child === null || child === false) continue;
    node.append(child instanceof Node ? child : String(child));
  }
  return node;
}

/**
 * h('div', { class: 'x', style: { '--w': '40%' }, onclick: fn }, child, 'text')
 * -> HTMLElement. Strings become text nodes, never markup.
 */
export function h(tag, attrs, ...children) {
  return build(document.createElement(tag), attrs, children);
}

/** Same as h(), for SVG elements. */
export function svg(tag, attrs, ...children) {
  return build(document.createElementNS(SVG_NS, tag), attrs, children);
}

/** True unless the viewer (or their system) asked for reduced motion. */
export function motionAllowed() {
  return document.documentElement.dataset.motion !== 'reduced';
}

// --- Formatting -----------------------------------------------------------

export function fmtScore(score) {
  return Number.isInteger(score) ? score.toLocaleString('en') : score.toFixed(1);
}

export function plural(n, noun) {
  return `${n.toLocaleString('en')} ${noun}${n === 1 ? '' : 's'}`;
}

/** Duration label from ms: "0.5s", "42s", "2m 5s", "3h 10m". */
export function fmtDuration(ms) {
  const s = Math.max(0, ms) / 1000;
  if (s < 60) return `${Math.round(s * 10) / 10}s`;
  const total = Math.round(s);
  const hours = Math.floor(total / 3600);
  const min = Math.floor((total % 3600) / 60);
  const sec = total % 60;
  if (hours) return min ? `${hours}h ${min}m` : `${hours}h`;
  return sec ? `${min}m ${sec}s` : `${min}m`;
}

function relTime(ts) {
  const diff = Date.now() - ts;
  if (diff < 45 * 1000) return 'just now';
  const min = Math.round(diff / 60000);
  if (min < 60) return `${min}m ago`;
  const hours = Math.round(min / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.round(hours / 24);
  if (days < 30) return `${days}d ago`;
  return new Date(ts).toLocaleDateString('en', { dateStyle: 'medium' });
}

/** Relative time for a ms-epoch timestamp, with the exact time on hover. */
export function timeEl(ts) {
  const date = new Date(ts);
  if (typeof ts !== 'number' || Number.isNaN(date.getTime())) return h('span', {}, '–');
  return h(
    'time',
    {
      datetime: date.toISOString(),
      title: date.toLocaleString('en', { dateStyle: 'medium', timeStyle: 'short' }),
    },
    relTime(ts),
  );
}

export const pageHash = (page) => `#/page?page=${encodeURIComponent(page)}`;
export const heatmapHash = (page) => `#/heatmap?page=${encodeURIComponent(page)}`;
export const sessionsHash = (page) => `#/sessions?page=${encodeURIComponent(page)}`;
export const sessionHash = (id) => `#/session?id=${encodeURIComponent(id)}`;

// --- Components -----------------------------------------------------------

/** The signal's colored shape. Decorative: always pair it with a text label. */
export function signalMark(key) {
  return h('span', { class: `sig-mark sig--${key}`, 'aria-hidden': 'true' });
}

/** One count chip per signal type that has activity. */
export function signalChips(counts) {
  const wrap = h('span', { class: 'chips' });
  for (const sig of SIGNALS) {
    const n = (counts && counts[sig.key]) || 0;
    if (n === 0) continue;
    wrap.append(
      h(
        'span',
        { class: `chip sig--${sig.key}`, title: `${sig.title}: ${n}` },
        signalMark(sig.key),
        h('span', {}, sig.label),
        h('b', {}, n.toLocaleString('en')),
      ),
    );
  }
  if (!wrap.childElementCount) wrap.append(h('span', { class: 'muted' }, 'None'));
  return wrap;
}

/** Score value with a bar showing its share of `max`. */
export function scoreMeter(score, max) {
  const share = max > 0 ? Math.max(0.03, Math.min(1, score / max)) : 0;
  return h(
    'span',
    { class: 'score-meter', title: `Weighted confusion score: ${fmtScore(score)}` },
    h('span', { class: 'score-meter-value' }, fmtScore(score)),
    h(
      'span',
      { class: 'score-meter-track', 'aria-hidden': 'true' },
      h('span', { class: 'score-meter-bar', style: { '--share': share.toFixed(3) } }),
    ),
  );
}

/** Largest score in a list. A loop, because Math.max(...list) can overflow the stack. */
export function maxScore(items) {
  return items.reduce((m, item) => Math.max(m, item.score), 0);
}

export function loadingEl(label = 'Loading…') {
  return h('p', { class: 'view-loading', role: 'status' }, label);
}

export function noticeCard(title, body, action) {
  return h(
    'div',
    { class: 'notice-card' },
    h('h2', {}, title),
    body && h('p', {}, body),
    action && h('p', { class: 'notice-action' }, action),
  );
}

export function errorCard(err, title = 'Could not load data') {
  const card = noticeCard(
    title,
    err && err.message ? err.message : 'Unexpected error.',
    h(
      'button',
      { type: 'button', class: 'btn', onclick: () => window.dispatchEvent(new Event('hashchange')) },
      'Try again',
    ),
  );
  card.classList.add('notice-card--error');
  card.setAttribute('role', 'alert');
  return card;
}

export function emptyGlyph() {
  return h('span', { class: 'empty-glyph', 'aria-hidden': 'true' });
}

/**
 * Let a click anywhere on a table row follow the row's link. Clicks on a link,
 * modified clicks and text selections keep their normal behavior.
 */
export function rowNavigates(row, hash) {
  row.addEventListener('click', (ev) => {
    if (ev.target.closest('a, button')) return;
    if (ev.ctrlKey || ev.metaKey || ev.shiftKey) return;
    if (String(window.getSelection())) return;
    location.hash = hash;
  });
}
