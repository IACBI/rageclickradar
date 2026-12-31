// RageClickRadar dashboard — page outline, the heatmap view's fallback.
//
// Used when a page cannot be shown in the preview frame. Plots every signal by
// type on a blank page of the right proportions, next to the page's top
// hotspots (the heatmap API returns no selector per point, so the names live in
// the list rather than on the plot).

import { SIGNAL_BY_KEY, h, signalChips } from './ui.js';
import { placePoint } from './heat.js';

const MAX_W = 520;
const MAX_H = 640;

function drawOutline(canvas, points, docW, docH) {
  const css = getComputedStyle(canvas);
  const color = (name) => css.getPropertyValue(name).trim();
  const scale = Math.min(MAX_W / docW, MAX_H / docH);
  const w = Math.max(40, Math.round(docW * scale));
  const hgt = Math.max(40, Math.round(docH * scale));
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = w * dpr;
  canvas.height = hgt * dpr;
  canvas.style.width = `${w}px`;

  const ctx = canvas.getContext('2d');
  ctx.scale(dpr, dpr);
  ctx.fillStyle = color('--surface-2');
  ctx.fillRect(0, 0, w, hgt);

  ctx.lineWidth = 1;
  ctx.strokeStyle = color('--surface');
  const fills = {};
  for (const key of Object.keys(SIGNAL_BY_KEY)) fills[key] = color(`--sig-${key}`);
  for (const p of points) {
    const sig = SIGNAL_BY_KEY[p.type];
    if (!sig || !Number.isFinite(p.x) || !Number.isFinite(p.y)) continue;
    const at = placePoint(p, docW, docH);
    const x = at.x * scale;
    const y = at.y * scale;
    const r = 3 + Math.min(p.n || 1, 8) * 0.4;
    ctx.beginPath();
    if (sig.points) {
      sig.points.forEach(([dx, dy], i) => ctx[i ? 'lineTo' : 'moveTo'](x + dx * r, y + dy * r));
      ctx.closePath();
    } else {
      ctx.arc(x, y, r, 0, Math.PI * 2);
    }
    ctx.fillStyle = fills[p.type];
    ctx.fill();
    ctx.stroke();
  }
}

/**
 * Render the outline into `el`, replacing its children. Call the returned
 * function when the outline goes away, or its theme observer outlives it.
 * @param {HTMLElement} el
 * @param {{points: Array, hotspots: Array, docW: number, docH: number, notice?: string}} data
 * @returns {() => void}
 */
export function renderWireframe(el, { points, hotspots, docW, docH, notice }) {
  const canvas = h('canvas', { role: 'img', 'aria-label': `Page outline with ${points.length} plotted signals` });
  const draw = () => drawOutline(canvas, points, docW, docH);

  el.replaceChildren(
    notice ? h('p', { class: 'banner' }, notice) : '',
    h(
      'div',
      { class: 'outline' },
      h('div', { class: 'outline-page' }, canvas),
      h(
        'section',
        {},
        h('h2', {}, 'Confusion hotspots'),
        hotspots.length
          ? h(
              'ol',
              { class: 'outline-hotspots' },
              ...hotspots
                .slice(0, 8)
                .map((hs) => h('li', {}, h('code', {}, hs.selector), signalChips(hs.counts))),
            )
          : h('p', { class: 'muted' }, 'No element on this page has a signal yet.'),
      ),
    ),
  );
  draw();

  // The canvas bakes in theme colors, so repaint it when the theme changes.
  const observer = new MutationObserver(draw);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  return () => observer.disconnect();
}
